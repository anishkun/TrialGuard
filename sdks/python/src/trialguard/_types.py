"""Public result types. The wire format is already snake_case, so fields map 1:1 to api/openapi.yaml."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Literal, Optional

Action = Literal["allow", "verify", "restrict"]
FeedbackOutcome = Literal[
    "confirmed_abuse",
    "confirmed_legit",
    "converted_to_paid",
    "trial_expired",
    "trial_active",
    "verification_passed",
    "verification_failed",
]


class TrialGuardError(Exception):
    """An API error (4xx/5xx) or a transport failure (timeout, network)."""

    def __init__(
        self,
        message: str,
        status: Optional[int],
        code: str,
        request_id: Optional[str] = None,
        param: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        #: HTTP status, or ``None`` for timeouts and network errors.
        self.status = status
        #: API error code (``invalid_email``, ``unauthorized``, …) or ``timeout`` / ``network_error``.
        self.code = code
        self.request_id = request_id
        self.param = param

    @property
    def retryable(self) -> bool:
        # Not "overloaded": the API is shedding load, and a retry would only add to it.
        return (self.status is None or self.status == 429 or self.status >= 500) and self.code != "overloaded"

    def __repr__(self) -> str:
        return f"TrialGuardError(status={self.status!r}, code={self.code!r}, message={self.message!r})"


@dataclass(frozen=True)
class Reason:
    code: str
    points: int
    message: str
    details: Dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class LinkedSignup:
    signup_id: str
    created_at: str
    status: str
    matched_on: List[str]
    external_user_id: Optional[str] = None


@dataclass(frozen=True)
class EvaluateResult:
    """Result of ``signups.evaluate``. ``failed_open`` is True when TrialGuard could not be reached."""

    action: Action
    recommended_action: Action
    #: 0–100, or ``None`` when the SDK failed open or the Free-plan quota is exceeded.
    score: Optional[int]
    #: ``None`` for dry runs and when the SDK failed open.
    signup_id: Optional[str]
    shadow_mode: bool
    reasons: List[Reason]
    linked_signups: List[LinkedSignup]
    #: Set this as the ``tg_did`` cookie: ``tg.set_device_cookie(response, result.device_id)``.
    device_id: Optional[str]
    thresholds: Optional[Dict[str, int]] = None
    signals: Dict[str, Any] = field(default_factory=dict)
    ruleset_version: Optional[str] = None
    evaluated_at: Optional[str] = None
    #: True when the Free plan's monthly cap is reached: not scored or stored, ``action`` is ``allow``.
    quota_exceeded: bool = False
    failed_open: bool = False
    error: Optional[TrialGuardError] = None

    @classmethod
    def from_api(cls, data: Dict[str, Any]) -> "EvaluateResult":
        return cls(
            action=data["action"],
            recommended_action=data.get("recommended_action", data["action"]),
            score=data["score"],
            signup_id=data.get("signup_id"),
            shadow_mode=bool(data.get("shadow_mode", False)),
            reasons=[
                Reason(code=r["code"], points=r["points"], message=r["message"], details=r.get("details") or {})
                for r in data.get("reasons", [])
            ],
            linked_signups=[
                LinkedSignup(
                    signup_id=l["signup_id"],
                    created_at=l["created_at"],
                    status=l["status"],
                    matched_on=list(l.get("matched_on", [])),
                    external_user_id=l.get("external_user_id"),
                )
                for l in data.get("linked_signups", [])
            ],
            device_id=data.get("device_id"),
            thresholds=data.get("thresholds"),
            signals=data.get("signals") or {},
            ruleset_version=data.get("ruleset_version"),
            evaluated_at=data.get("evaluated_at"),
            quota_exceeded=bool(data.get("quota_exceeded", False)),
        )

    @classmethod
    def failed(cls, error: TrialGuardError, device_id: Optional[str]) -> "EvaluateResult":
        return cls(
            action="allow",
            recommended_action="allow",
            score=None,
            signup_id=None,
            shadow_mode=False,
            reasons=[],
            linked_signups=[],
            device_id=device_id,
            failed_open=True,
            error=error,
        )
