"""Runs the quickstart's Python block (QS_SNIPPET) as written, inside a minimal stand-in for Flask.

The block is the reader's route; this file plays Flask and the reader's own user functions. For
each email in QS_EMAILS it calls the route once and prints what happened as JSON.
"""
import json
import os

routes = {}
calls = []


class App:
    def post(self, path):
        def register(fn):
            routes[path] = fn
            return fn

        return register


class Request:
    remote_addr = "11.9.9.9"
    headers = {"User-Agent": "quickstart-python"}

    def __init__(self):
        self.body = {}
        self.cookies = {}

    def get_json(self):
        return self.body


class Response:
    def __init__(self, body, status=200):
        self.body = body
        self.status = status
        self.cookies = {}

    def set_cookie(self, key, value, **options):
        self.cookies[key] = dict(value=value, **options)


def make_response(body, status=200):
    return Response(body, status)


def create_user_and_start_trial(body, tg_signup_id):
    calls.append(["trial", tg_signup_id])
    return Response({"ok": True})


def create_user_pending_verification(body, tg_signup_id):
    calls.append(["pending_verification", tg_signup_id])
    return Response({"ok": True})


request = Request()
exec(
    os.environ["QS_SNIPPET"],
    {
        "app": App(),
        "request": request,
        "make_response": make_response,
        "create_user_and_start_trial": create_user_and_start_trial,
        "create_user_pending_verification": create_user_pending_verification,
    },
)

out = []
for email in json.loads(os.environ["QS_EMAILS"]):
    request.body = {"email": email}
    before = len(calls)
    resp = routes["/api/signup"]()
    out.append(
        {
            "email": email,
            "status": resp.status,
            "body": resp.body,
            "call": calls[-1] if len(calls) > before else None,
            "cookie": resp.cookies.get("tg_did"),
        }
    )
print(json.dumps(out))
