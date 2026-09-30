import asyncio
import json
import pathlib
import time

import httpx
import pytest

from trialguard import (
    AsyncTrialGuard,
    TrialGuard,
    TrialGuardError,
    device_cookie_header,
    get_device_cookie,
    set_device_cookie,
)
from trialguard._client import _EVALUATE_FIELDS

SK = "tg_sk_test_" + "a" * 32
UUID = "3f9c2a1e-7b4d-4e8a-9c1f-2d5e6a7b8c9d"

API_RESULT = {
    "signup_id": "sg_01J7Q4M2X8",
    "score": 92,
    "action": "allow",
    "recommended_action": "restrict",
    "shadow_mode": True,
    "thresholds": {"verify": 50, "restrict": 80},
    "reasons": [{"code": "LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL", "points": 50, "message": "m", "details": {"linked_signup_id": "sg_X"}}],
    "linked_signups": [{"signup_id": "sg_X", "created_at": "2026-07-02T09:14:31Z", "status": "trial_expired", "matched_on": ["email_normalized"]}],
    "device_id": UUID,
    "signals": {"velocity": {"device_24h": 1}},
    "ruleset_version": "2026-09-23.1",
    "evaluated_at": "2026-09-23T10:00:00Z",
}


def client(handler, **kw):
    calls = []

    def record(request: httpx.Request):
        calls.append(request)
        return handler(request)

    return TrialGuard(secret_key=SK, api_base="https://api.test", http_client=httpx.Client(transport=httpx.MockTransport(record)), **kw), calls


def body(request: httpx.Request):
    return json.loads(request.content) if request.content else None


# --- construction -------------------------------------------------------------------------------


def test_refuses_publishable_and_malformed_keys():
    with pytest.raises(ValueError, match="publishable key"):
        TrialGuard(secret_key="tg_pk_live_" + "a" * 32)
    with pytest.raises(ValueError, match="tg_sk_"):
        TrialGuard(secret_key="nope")


# --- evaluate -----------------------------------------------------------------------------------


def test_evaluate_sends_the_contract_and_parses_the_result():
    tg, calls = client(lambda r: httpx.Response(200, json=API_RESULT))
    r = tg.signups.evaluate(
        email="alice+trial2@gmail.com",
        ip="203.0.113.42",
        user_agent="UA",
        client_token="tgct_v1.x.y",
        device_id_cookie=UUID,
        external_user_id=None,
        metadata={"planName": "pro-trial"},
    )
    req = calls[0]
    assert str(req.url) == "https://api.test/v1/signups/evaluate"
    assert req.headers["authorization"] == f"Bearer {SK}"
    assert len(req.headers["idempotency-key"]) == 36
    assert body(req) == {
        "email": "alice+trial2@gmail.com",
        "ip": "203.0.113.42",
        "user_agent": "UA",
        "client_token": "tgct_v1.x.y",
        "device_id_cookie": UUID,
        "metadata": {"planName": "pro-trial"},
    }
    assert r.score == 92 and r.recommended_action == "restrict" and r.shadow_mode is True
    assert r.device_id == UUID and r.failed_open is False
    assert r.reasons[0].details == {"linked_signup_id": "sg_X"}
    assert r.linked_signups[0].matched_on == ["email_normalized"]


def test_evaluate_fails_open_on_timeout_within_budget_and_reports_it():
    errors = []

    def slow(_r):
        raise httpx.ReadTimeout("slow")

    tg, _ = client(slow, timeout=0.2, on_error=errors.append)
    t0 = time.monotonic()
    r = tg.signups.evaluate(email="a@b.co", device_id_cookie=UUID)
    assert time.monotonic() - t0 < 1.0
    assert (r.action, r.score, r.failed_open, r.signup_id, r.device_id) == ("allow", None, True, None, UUID)
    assert r.error.code == "timeout"
    assert len(errors) == 1


@pytest.mark.parametrize(
    "handler",
    [
        lambda r: httpx.Response(500, json={"error": {"code": "internal_error", "message": "boom"}}),
        lambda r: httpx.Response(401, json={"error": {"code": "unauthorized", "message": "bad key"}}),
        lambda r: (_ for _ in ()).throw(httpx.ConnectError("refused")),
        lambda r: httpx.Response(200, content=b"not json"),
    ],
)
def test_evaluate_never_raises(handler):
    tg, _ = client(handler)
    r = tg.signups.evaluate(email="a@b.co")
    assert r.failed_open is True and r.action == "allow"


def test_evaluate_raises_on_unknown_fields_so_typos_fail_loudly():
    tg, calls = client(lambda r: httpx.Response(200, json=API_RESULT))
    with pytest.raises(TypeError, match="userAgent"):
        tg.signups.evaluate(email="a@b.co", userAgent="camelCase typo")
    assert calls == []


def test_retries_once_with_the_same_idempotency_key():
    n = {"i": 0}

    def flaky(_r):
        n["i"] += 1
        return httpx.Response(503) if n["i"] == 1 else httpx.Response(200, json=API_RESULT)

    tg, calls = client(flaky)
    assert tg.signups.evaluate(email="a@b.co").failed_open is False
    assert len(calls) == 2
    assert calls[0].headers["idempotency-key"] == calls[1].headers["idempotency-key"]


def test_does_not_retry_503_overloaded():
    tg, calls = client(lambda r: httpx.Response(503, json={"error": {"code": "overloaded", "message": "shedding"}}))
    r = tg.signups.evaluate(email="a@b.co")
    assert len(calls) == 1
    assert r.failed_open is True and r.action == "allow"
    assert (r.error.status, r.error.code, r.error.retryable) == (503, "overloaded", False)


def test_does_not_retry_a_400():
    tg, calls = client(lambda r: httpx.Response(400, json={"error": {"code": "invalid_email", "message": "bad", "param": "email"}}))
    r = tg.signups.evaluate(email="nope")
    assert len(calls) == 1
    assert (r.error.status, r.error.code, r.error.param) == (400, "invalid_email", "email")


def test_tampered_cookie_is_not_echoed_when_failing_open():
    tg, _ = client(lambda r: httpx.Response(503))
    assert tg.signups.evaluate(email="a@b.co", device_id_cookie="x; Path=/").device_id is None


# --- other calls raise ----------------------------------------------------------------------------


def test_other_calls_map_paths_and_raise_trialguard_error():
    def handler(r: httpx.Request):
        if r.method == "DELETE":
            return httpx.Response(204)
        if r.url.path.endswith("/delete-by-email"):
            return httpx.Response(200, json={"deleted_count": 1, "deleted_signup_ids": ["sg_1"]})
        if r.url.path.endswith("/settings"):
            return httpx.Response(200, json={"shadow_mode": False})
        if r.url.path.endswith("/missing"):
            return httpx.Response(404, json={"error": {"code": "not_found", "message": "No such signup", "request_id": "req_1"}})
        return httpx.Response(200, json={**API_RESULT, "status": "converted_to_paid"})

    tg, calls = client(handler)
    assert tg.signups.feedback("sg_1", "converted_to_paid", note="upgraded")["status"] == "converted_to_paid"
    assert tg.signups.get("sg_1")["signup_id"] == "sg_01J7Q4M2X8"
    assert tg.signups.delete("sg_1") is None
    assert tg.signups.delete_by_email("a@b.co")["deleted_count"] == 1
    assert tg.settings.update(shadow_mode=False) == {"shadow_mode": False}
    assert [f"{c.method} {c.url.path}" for c in calls] == [
        "POST /v1/signups/sg_1/feedback",
        "GET /v1/signups/sg_1",
        "DELETE /v1/signups/sg_1",
        "POST /v1/signups/delete-by-email",
        "PATCH /v1/settings",
    ]
    assert body(calls[0]) == {"outcome": "converted_to_paid", "source": "api", "note": "upgraded"}
    with pytest.raises(TrialGuardError) as e:
        tg.signups.get("missing")
    assert (e.value.status, e.value.code, e.value.request_id, e.value.retryable) == (404, "not_found", "req_1", False)


# --- async --------------------------------------------------------------------------------------


def test_async_client_has_the_same_contract():
    async def run():
        calls = []

        def handler(r):
            calls.append(r)
            return httpx.Response(200, json=API_RESULT)

        async with AsyncTrialGuard(
            secret_key=SK, api_base="https://api.test", http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))
        ) as tg:
            r = await tg.signups.evaluate(email="a@b.co", ip="203.0.113.42")
            assert r.score == 92 and r.failed_open is False
            assert body(calls[0]) == {"email": "a@b.co", "ip": "203.0.113.42"}

        async with AsyncTrialGuard(
            secret_key=SK,
            api_base="https://api.test",
            http_client=httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(503))),
        ) as tg:
            r = await tg.signups.evaluate(email="a@b.co")
            assert r.failed_open is True

    asyncio.run(run())


# --- cookies ------------------------------------------------------------------------------------


class FakeResponse:
    """Same set_cookie signature as Flask/Werkzeug, Django and Starlette responses."""

    def __init__(self):
        self.cookies = []

    def set_cookie(self, key, value="", max_age=None, expires=None, path="/", domain=None, secure=False, httponly=False, samesite=None):
        self.cookies.append(dict(key=key, value=value, max_age=max_age, path=path, domain=domain, secure=secure, httponly=httponly, samesite=samesite))


def test_set_device_cookie_uses_the_quickstart_attributes():
    resp = FakeResponse()
    TrialGuard.set_device_cookie(resp, UUID)
    assert resp.cookies == [
        dict(key="tg_did", value=UUID, max_age=34_560_000, path="/", domain=None, secure=True, httponly=True, samesite="Lax")
    ]
    assert device_cookie_header(UUID) == f"tg_did={UUID}; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax"


def test_set_device_cookie_ignores_bad_input_and_never_raises():
    resp = FakeResponse()
    set_device_cookie(resp, None)
    set_device_cookie(resp, "x; Domain=evil.com")
    set_device_cookie(None, UUID)

    class Broken:
        def set_cookie(self, *a, **k):
            raise RuntimeError("headers already sent")

    set_device_cookie(Broken(), UUID)
    assert resp.cookies == []


def test_get_device_cookie_reads_flask_starlette_and_django_requests():
    class Flask:
        cookies = {"tg_did": UUID}

    class Django:
        COOKIES = {"tg_did": UUID}

    class Tampered:
        cookies = {"tg_did": "garbage"}

    assert get_device_cookie(Flask()) == UUID
    assert get_device_cookie(Django()) == UUID
    assert get_device_cookie(Tampered()) is None
    assert get_device_cookie(object()) is None


# --- contract -----------------------------------------------------------------------------------


def test_evaluate_fields_match_the_openapi_contract():
    yaml = pytest.importorskip("yaml")
    spec = yaml.safe_load((pathlib.Path(__file__).parents[3] / "api" / "openapi.yaml").read_text(encoding="utf-8"))
    assert sorted(_EVALUATE_FIELDS) == sorted(spec["components"]["schemas"]["EvaluateRequest"]["properties"])


def test_evaluate_surfaces_the_free_plan_quota():
    over = {**API_RESULT, "signup_id": None, "score": None, "action": "allow", "recommended_action": "allow",
            "reasons": [], "linked_signups": [], "signals": {}, "quota_exceeded": True}
    tg, _ = client(lambda r: httpx.Response(200, json=over, headers={"TrialGuard-Warning": "quota_exceeded"}))
    r = tg.signups.evaluate(email="a@b.co")
    assert (r.action, r.score, r.quota_exceeded, r.failed_open) == ("allow", None, True, False)
    assert client(lambda r: httpx.Response(200, json=API_RESULT))[0].signups.evaluate(email="a@b.co").quota_exceeded is False
