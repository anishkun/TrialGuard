"""TrialGuard server SDK (docs/quickstart.md Step 2).

``signups.evaluate`` never raises at runtime (only ``TypeError`` for an unknown field name, which
is a bug in the calling code and surfaces in development): if TrialGuard is unreachable, slow or rejects the call, it
returns ``EvaluateResult(action="allow", score=None, failed_open=True, error=...)`` within
``timeout`` seconds (NFR-2.2). Every other method raises :class:`TrialGuardError`, because
feedback, deletion and settings calls are not on your signup path.
"""

from __future__ import annotations

import re
import time
import uuid
from typing import Any, Callable, Dict, Optional, Tuple

import httpx

from ._cookies import get_device_cookie, is_device_id, set_device_cookie
from ._types import EvaluateResult, TrialGuardError

__version__ = "0.1.0"

DEFAULT_API_BASE = "https://api.trialguard.dev"
_SECRET_KEY = re.compile(r"^tg_sk_(live|test)_[A-Za-z0-9]{32}$")
_MIN_RETRY_BUDGET = 0.15  # seconds of budget needed to bother retrying

_EVALUATE_FIELDS = (
    "email",
    "ip",
    "user_agent",
    "client_token",
    "device_id_cookie",
    "external_user_id",
    "phone",
    "recovery_email",
    "payment_fingerprint",
    "trial_length_days",
    "dry_run",
    "metadata",
)


def _check_key(secret_key: str) -> None:
    if not isinstance(secret_key, str) or not _SECRET_KEY.match(secret_key):
        if isinstance(secret_key, str) and secret_key.startswith("tg_pk_"):
            raise ValueError("TrialGuard: that is a publishable key (tg_pk_…). The server SDK needs a secret key (tg_sk_…).")
        raise ValueError("TrialGuard: secret_key must look like tg_sk_live_… or tg_sk_test_…")


def _evaluate_body(fields: Dict[str, Any]) -> Dict[str, Any]:
    unknown = set(fields) - set(_EVALUATE_FIELDS)
    if unknown:
        raise TypeError(f"evaluate() got unexpected fields: {', '.join(sorted(unknown))}")
    return {k: v for k, v in fields.items() if v is not None and v != ""}


def _error_from_response(res: httpx.Response) -> TrialGuardError:
    try:
        err = res.json().get("error", {})
    except Exception:  # noqa: BLE001
        err = {}
    return TrialGuardError(
        err.get("message") or f"HTTP {res.status_code}",
        res.status_code,
        err.get("code") or "http_error",
        err.get("request_id"),
        err.get("param"),
    )


def _safe(method: str, idempotency_key: Optional[str]) -> bool:
    return method in ("GET", "DELETE") or idempotency_key is not None


class _Base:
    def __init__(
        self,
        secret_key: str,
        timeout: float = 1.0,
        api_base: str = DEFAULT_API_BASE,
        on_error: Optional[Callable[[TrialGuardError], None]] = None,
    ) -> None:
        _check_key(secret_key)
        self._key = secret_key
        self._timeout = timeout
        self._base = api_base.rstrip("/")
        self._on_error = on_error

    def _headers(self, idempotency_key: Optional[str], has_body: bool) -> Dict[str, str]:
        h = {"authorization": f"Bearer {self._key}", "user-agent": f"trialguard-python/{__version__}"}
        if has_body:
            h["content-type"] = "application/json"
        if idempotency_key:
            h["idempotency-key"] = idempotency_key
        return h

    def _report(self, error: TrialGuardError) -> None:
        if self._on_error:
            try:
                self._on_error(error)
            except Exception:  # noqa: BLE001
                pass

    # Framework helpers ------------------------------------------------------------------------

    @staticmethod
    def set_device_cookie(response: Any, device_id: Optional[str], secure: bool = True, domain: Optional[str] = None) -> None:
        """Set the ``tg_did`` HttpOnly cookie on your Flask / Django / FastAPI response."""
        set_device_cookie(response, device_id, secure=secure, domain=domain)

    @staticmethod
    def get_device_cookie(request: Any) -> Optional[str]:
        """Read ``tg_did`` from your request."""
        return get_device_cookie(request)


# --------------------------------------------------------------------------------------------
# Sync
# --------------------------------------------------------------------------------------------


class TrialGuard(_Base):
    """Synchronous client (Flask, Django, scripts)::

        tg = TrialGuard(secret_key=os.environ["TRIALGUARD_SECRET_KEY"])
        result = tg.signups.evaluate(email=..., ip=..., user_agent=..., client_token=..., device_id_cookie=...)
        tg.set_device_cookie(response, result.device_id)
    """

    def __init__(
        self,
        secret_key: str,
        timeout: float = 1.0,
        api_base: str = DEFAULT_API_BASE,
        on_error: Optional[Callable[[TrialGuardError], None]] = None,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        super().__init__(secret_key, timeout, api_base, on_error)
        self._http = http_client or httpx.Client()
        self.signups = _Signups(self)
        self.settings = _Settings(self)

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "TrialGuard":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def _request(self, method: str, path: str, json: Any = None, idempotency_key: Optional[str] = None) -> Any:
        deadline = time.monotonic() + self._timeout
        last: Optional[TrialGuardError] = None
        for attempt in range(2):
            remaining = deadline - time.monotonic()
            if attempt > 0 and remaining < _MIN_RETRY_BUDGET:
                break
            try:
                res = self._http.request(
                    method,
                    f"{self._base}/v1{path}",
                    json=json,
                    headers=self._headers(idempotency_key, json is not None),
                    timeout=max(remaining, 0.001),
                )
            except httpx.TimeoutException:
                last = TrialGuardError(f"TrialGuard did not answer within {self._timeout}s", None, "timeout")
            except httpx.HTTPError as e:
                last = TrialGuardError(f"Could not reach TrialGuard: {e}", None, "network_error")
            else:
                if res.status_code == 204:
                    return None
                if res.is_success:
                    return res.json()
                last = _error_from_response(res)
            if not last.retryable or not _safe(method, idempotency_key):
                break
        assert last is not None
        raise last


class _Signups:
    def __init__(self, tg: TrialGuard) -> None:
        self._tg = tg

    def evaluate(self, *, idempotency_key: Optional[str] = None, **fields: Any) -> EvaluateResult:
        """Score a signup. Never raises — see the module docstring."""
        # Unknown fields are a bug in the caller's code, not an outage: raise like any bad kwarg,
        # so a typo such as `userAgent=` fails loudly in development instead of failing open forever.
        body = _evaluate_body(fields)
        cookie = fields.get("device_id_cookie")
        try:
            data = self._tg._request("POST", "/signups/evaluate", body, idempotency_key or str(uuid.uuid4()))
            return EvaluateResult.from_api(data)
        except Exception as e:  # noqa: BLE001 — fail open on *anything*
            error = e if isinstance(e, TrialGuardError) else TrialGuardError(str(e), None, "sdk_error")
            self._tg._report(error)
            return EvaluateResult.failed(error, cookie if is_device_id(cookie) else None)

    def get(self, signup_id: str) -> Dict[str, Any]:
        return self._tg._request("GET", f"/signups/{_quote(signup_id)}")

    def feedback(self, signup_id: str, outcome: str, note: Optional[str] = None) -> Dict[str, Any]:
        """Report the real outcome — this is what makes the scores get better for you."""
        body = {"outcome": outcome, "source": "api", **({"note": note} if note else {})}
        return self._tg._request("POST", f"/signups/{_quote(signup_id)}/feedback", body)

    def delete(self, signup_id: str) -> None:
        self._tg._request("DELETE", f"/signups/{_quote(signup_id)}")

    def delete_by_email(self, email: str) -> Dict[str, Any]:
        return self._tg._request("POST", "/signups/delete-by-email", {"email": email})


class _Settings:
    def __init__(self, tg: TrialGuard) -> None:
        self._tg = tg

    def get(self) -> Dict[str, Any]:
        return self._tg._request("GET", "/settings")

    def update(self, **patch: Any) -> Dict[str, Any]:
        return self._tg._request("PATCH", "/settings", patch)


# --------------------------------------------------------------------------------------------
# Async
# --------------------------------------------------------------------------------------------


class AsyncTrialGuard(_Base):
    """Asynchronous client (FastAPI, Starlette, aiohttp)::

        tg = AsyncTrialGuard(secret_key=os.environ["TRIALGUARD_SECRET_KEY"])
        result = await tg.signups.evaluate(email=..., ip=..., user_agent=..., client_token=...)
    """

    def __init__(
        self,
        secret_key: str,
        timeout: float = 1.0,
        api_base: str = DEFAULT_API_BASE,
        on_error: Optional[Callable[[TrialGuardError], None]] = None,
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        super().__init__(secret_key, timeout, api_base, on_error)
        self._http = http_client or httpx.AsyncClient()
        self.signups = _AsyncSignups(self)
        self.settings = _AsyncSettings(self)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncTrialGuard":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.aclose()

    async def _request(self, method: str, path: str, json: Any = None, idempotency_key: Optional[str] = None) -> Any:
        deadline = time.monotonic() + self._timeout
        last: Optional[TrialGuardError] = None
        for attempt in range(2):
            remaining = deadline - time.monotonic()
            if attempt > 0 and remaining < _MIN_RETRY_BUDGET:
                break
            try:
                res = await self._http.request(
                    method,
                    f"{self._base}/v1{path}",
                    json=json,
                    headers=self._headers(idempotency_key, json is not None),
                    timeout=max(remaining, 0.001),
                )
            except httpx.TimeoutException:
                last = TrialGuardError(f"TrialGuard did not answer within {self._timeout}s", None, "timeout")
            except httpx.HTTPError as e:
                last = TrialGuardError(f"Could not reach TrialGuard: {e}", None, "network_error")
            else:
                if res.status_code == 204:
                    return None
                if res.is_success:
                    return res.json()
                last = _error_from_response(res)
            if not last.retryable or not _safe(method, idempotency_key):
                break
        assert last is not None
        raise last


class _AsyncSignups:
    def __init__(self, tg: AsyncTrialGuard) -> None:
        self._tg = tg

    async def evaluate(self, *, idempotency_key: Optional[str] = None, **fields: Any) -> EvaluateResult:
        body = _evaluate_body(fields)  # unknown fields raise TypeError, as in the sync client
        cookie = fields.get("device_id_cookie")
        try:
            data = await self._tg._request("POST", "/signups/evaluate", body, idempotency_key or str(uuid.uuid4()))
            return EvaluateResult.from_api(data)
        except Exception as e:  # noqa: BLE001
            error = e if isinstance(e, TrialGuardError) else TrialGuardError(str(e), None, "sdk_error")
            self._tg._report(error)
            return EvaluateResult.failed(error, cookie if is_device_id(cookie) else None)

    async def get(self, signup_id: str) -> Dict[str, Any]:
        return await self._tg._request("GET", f"/signups/{_quote(signup_id)}")

    async def feedback(self, signup_id: str, outcome: str, note: Optional[str] = None) -> Dict[str, Any]:
        body = {"outcome": outcome, "source": "api", **({"note": note} if note else {})}
        return await self._tg._request("POST", f"/signups/{_quote(signup_id)}/feedback", body)

    async def delete(self, signup_id: str) -> None:
        await self._tg._request("DELETE", f"/signups/{_quote(signup_id)}")

    async def delete_by_email(self, email: str) -> Dict[str, Any]:
        return await self._tg._request("POST", "/signups/delete-by-email", {"email": email})


class _AsyncSettings:
    def __init__(self, tg: AsyncTrialGuard) -> None:
        self._tg = tg

    async def get(self) -> Dict[str, Any]:
        return await self._tg._request("GET", "/settings")

    async def update(self, **patch: Any) -> Dict[str, Any]:
        return await self._tg._request("PATCH", "/settings", patch)


def _quote(signup_id: str) -> str:
    from urllib.parse import quote

    return quote(signup_id, safe="")


__all__: Tuple[str, ...] = ("TrialGuard", "AsyncTrialGuard", "__version__")
