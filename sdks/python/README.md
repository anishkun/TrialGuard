# trialguard (Python)

Server SDK for [TrialGuard](https://trialguard.dev). It scores new signups for the likelihood that they are a repeat free-trial user and returns `allow`, `verify` or `restrict` along with the reasons.

```bash
pip install trialguard
```

Requires Python 3.9+. The only dependency is `httpx`.

## Evaluate a signup

```python
import os
from trialguard import TrialGuard

tg = TrialGuard(secret_key=os.environ["TRIALGUARD_SECRET_KEY"])

@app.post("/api/signup")          # Flask shown; Django and FastAPI work the same way
def signup():
    body = request.get_json()
    result = tg.signups.evaluate(
        email=body["email"],
        ip=request.remote_addr,                      # the real client IP behind your proxy
        user_agent=request.headers.get("User-Agent"),
        client_token=body.get("tg_token"),           # from TrialGuard.getToken() in the browser; None is fine
        device_id_cookie=tg.get_device_cookie(request),
    )

    if result.action == "allow":
        resp = create_user_and_start_trial(body, tg_signup_id=result.signup_id)
    elif result.action == "verify":
        resp = create_user_pending_verification(body, tg_signup_id=result.signup_id)
    else:
        resp = make_response({"error": "Please contact support to start your trial."}, 403)

    tg.set_device_cookie(resp, result.device_id)     # one line: see "Why the cookie?" in the quickstart
    return resp
```

For FastAPI and other async frameworks, use `AsyncTrialGuard`. Its API is identical, with `await` on each call.

## Fail-open

`signups.evaluate` never raises at runtime. The one exception is a `TypeError` for an unknown field name such as `userAgent=`: that is a bug in your code, so it fails loudly in development. If TrialGuard is unreachable, slow (1 s default budget, including one retry) or rejects the call, it returns:

```python
EvaluateResult(action="allow", score=None, failed_open=True, error=TrialGuardError(...))
```

Your signups never depend on TrialGuard's uptime. Pass `on_error=` to log or count these failures. Every other method (`feedback`, `get`, `delete`, `delete_by_email`, `settings`) raises `TrialGuardError`, because those calls are not on your signup path.

## Close the loop, delete data

```python
tg.signups.feedback(user.tg_signup_id, "converted_to_paid")
tg.signups.feedback(user.tg_signup_id, "confirmed_abuse", note="support ticket #123")
tg.signups.delete(user.tg_signup_id)
tg.signups.delete_by_email(user.email)
```

## Development

```bash
python -m venv .venv && .venv/bin/pip install -e ".[test]"
.venv/bin/python -m pytest
```
