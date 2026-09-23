"""The ``tg_did`` device cookie (docs/08-client-token-spec.md §8.9).

It must be set by *your* server on *your* domain: a server-set HttpOnly cookie is exempt from
Safari's 7-day cap on script-written storage, which is shorter than a trial.
"""

from __future__ import annotations

import re
from typing import Any, Optional

DEVICE_COOKIE = "tg_did"
MAX_AGE_SECONDS = 34_560_000  # 400 days, the most Chrome honours
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def is_device_id(value: Any) -> bool:
    return isinstance(value, str) and bool(_UUID.match(value))


def device_cookie_header(device_id: str, secure: bool = True, domain: Optional[str] = None) -> str:
    """The exact ``Set-Cookie`` value, for frameworks without a ``set_cookie`` method."""
    parts = [f"{DEVICE_COOKIE}={device_id}", f"Max-Age={MAX_AGE_SECONDS}", "Path=/"]
    if domain:
        parts.append(f"Domain={domain}")
    if secure:
        parts.append("Secure")
    parts += ["HttpOnly", "SameSite=Lax"]
    return "; ".join(parts)


def set_device_cookie(response: Any, device_id: Optional[str], secure: bool = True, domain: Optional[str] = None) -> None:
    """Set ``tg_did`` on a Flask, Django, Starlette/FastAPI or Werkzeug response.

    All of them expose ``set_cookie(key, value, max_age, path, domain, secure, httponly, samesite)``.
    Invalid or missing ids are ignored, and this never raises: a cookie helper must not break a
    signup response.
    """
    if not is_device_id(device_id) or response is None:
        return
    try:
        set_cookie = getattr(response, "set_cookie", None)
        if callable(set_cookie):
            set_cookie(
                DEVICE_COOKIE,
                device_id,
                max_age=MAX_AGE_SECONDS,
                path="/",
                domain=domain,
                secure=secure,
                httponly=True,
                samesite="Lax",
            )
            return
        headers = getattr(response, "headers", None)
        if headers is not None and hasattr(headers, "append"):
            headers.append("set-cookie", device_cookie_header(device_id, secure, domain))  # type: ignore[arg-type]
    except Exception:  # noqa: BLE001
        pass


def get_device_cookie(request: Any) -> Optional[str]:
    """Read ``tg_did`` from a Flask/Starlette (``request.cookies``) or Django (``request.COOKIES``) request."""
    try:
        for attr in ("cookies", "COOKIES"):
            jar = getattr(request, attr, None)
            if jar is not None and hasattr(jar, "get"):
                value = jar.get(DEVICE_COOKIE)
                return value if is_device_id(value) else None
    except Exception:  # noqa: BLE001
        return None
    return None
