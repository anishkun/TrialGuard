"""Quickstart flow against a running TrialGuard API. Driven by apps/api/test/server-sdks.test.ts.

Env: TG_API_BASE, TG_SECRET_KEY, TG_DEAD_API_BASE (an address nothing listens on).
Prints one JSON object with what each step returned.
"""

import asyncio
import json
import os
import sys
import uuid

from trialguard import AsyncTrialGuard, TrialGuard


class Response:
    def __init__(self):
        self.cookies = {}

    def set_cookie(self, key, value, **attrs):
        self.cookies[key] = {"value": value, **attrs}


def main() -> None:
    base, key = os.environ["TG_API_BASE"], os.environ["TG_SECRET_KEY"]
    out = {}
    email_local = f"py.{uuid.uuid4().hex[:8]}"
    with TrialGuard(secret_key=key, api_base=base) as tg:
        first = tg.signups.evaluate(email=f"{email_local}@gmail.com", ip="11.9.9.9", user_agent="python-flow")
        if first.failed_open:
            sys.exit(f"first evaluate failed open: {first.error!r}")
        resp = Response()
        tg.set_device_cookie(resp, first.device_id)
        out["first"] = {"signup_id": first.signup_id, "failed_open": first.failed_open, "cookie": resp.cookies.get("tg_did")}

        second = tg.signups.evaluate(
            email=f"{email_local}+again@gmail.com",
            ip="11.9.9.10",
            user_agent="python-flow-2",
            device_id_cookie=first.device_id,
        )
        out["second"] = {
            "device_id_same": second.device_id == first.device_id,
            "linked": [l.signup_id for l in second.linked_signups],
            "matched_on": [l.matched_on for l in second.linked_signups],
            "codes": [r.code for r in second.reasons],
        }

        out["feedback_status"] = tg.signups.feedback(first.signup_id, "confirmed_abuse", note="py flow")["status"]
        out["get_status"] = tg.signups.get(first.signup_id)["status"]
        out["settings_shadow"] = tg.settings.get()["shadow_mode"]
        out["deleted"] = tg.signups.delete_by_email(f"{email_local}@gmail.com")["deleted_count"]

    dead = TrialGuard(secret_key=key, api_base=os.environ["TG_DEAD_API_BASE"], timeout=0.5)
    failed = dead.signups.evaluate(email="x@gmail.com")
    out["dead"] = {"failed_open": failed.failed_open, "action": failed.action, "code": failed.error.code}

    async def run_async():
        async with AsyncTrialGuard(secret_key=key, api_base=base) as atg:
            r = await atg.signups.evaluate(email=f"{email_local}.async@gmail.com", ip="11.9.9.11")
            return {"failed_open": r.failed_open, "has_id": r.signup_id is not None}

    out["async"] = asyncio.run(run_async())
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
