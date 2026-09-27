"""TrialGuard server SDK: score signups for repeat free-trial abuse, fail-open by default."""

from ._client import AsyncTrialGuard, TrialGuard, __version__
from ._cookies import DEVICE_COOKIE, device_cookie_header, get_device_cookie, set_device_cookie
from ._types import Action, EvaluateResult, FeedbackOutcome, LinkedSignup, Reason, TrialGuardError

__all__ = [
    "TrialGuard",
    "AsyncTrialGuard",
    "EvaluateResult",
    "Reason",
    "LinkedSignup",
    "TrialGuardError",
    "Action",
    "FeedbackOutcome",
    "set_device_cookie",
    "get_device_cookie",
    "device_cookie_header",
    "DEVICE_COOKIE",
    "__version__",
]
