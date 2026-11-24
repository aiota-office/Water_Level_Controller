"""Login limit, sessions (refresh / logout), pagination, /api/v1 with the old paths kept, and the error format.
Run from the backend folder:  python -m pytest -q tests/test_api_v1.py
"""
import os
import tempfile

# Same temporary SQLite file as test_api.py when both run in one go (the settings are read once, on first import).
os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'test.db')}")
os.environ.setdefault("ADMIN_EMAIL", "dev@test.com")
os.environ.setdefault("ADMIN_PASSWORD", "devpass123")
os.environ.setdefault("FIRMWARE_AUTO_CHECK", "0")
os.environ.setdefault("MQTT_HOST", "")
os.environ.setdefault("AIOTA_EMAIL", "")
os.environ.setdefault("SMTP_HOST", "")
os.environ.setdefault("EMAIL_VERIFY", "0")
os.environ.setdefault("TWILIO_SID", "")
os.environ.setdefault("FAST2SMS_KEY", "")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import config, ratelimit  # noqa: E402
from app.main import app  # noqa: E402

DEV_EMAIL, DEV_PASSWORD = os.environ["ADMIN_EMAIL"], os.environ["ADMIN_PASSWORD"]


@app.get("/api/v1/_boom", include_in_schema=False)
def _boom():
    raise RuntimeError("secret detail that must not reach the caller")


@pytest.fixture(scope="module")
def client():
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


@pytest.fixture(autouse=True)
def fresh_limits():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


def login_raw(client, email, password, path="/api/v1/auth/login"):
    return client.post(path, json={"email": email, "password": password})


def login(client, email, password):
    r = login_raw(client, email, password)
    assert r.status_code == 200, r.text
    return r.json()


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def make_user(client, email, password, role="technician"):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    r = client.post("/api/v1/users", headers=dev, json={"email": email, "password": password, "role": role})
    assert r.status_code in (201, 409), r.text
    return r.json().get("id")


# ---------- wrong-password limit ----------

def test_five_wrong_passwords_lock_the_login_for_a_while(client):
    make_user(client, "lock1@test.com", "right123")
    for _ in range(config.LOGIN_MAX_FAILURES):
        assert login_raw(client, "lock1@test.com", "wrong").status_code == 401
    r = login_raw(client, "lock1@test.com", "right123")        # even the right password waits now
    assert r.status_code == 429 and r.json()["code"] == "too_many_requests"
    assert int(r.headers["retry-after"]) > 0 and "minute" in r.json()["detail"]
    ratelimit.reset_all()
    assert login_raw(client, "lock1@test.com", "right123").status_code == 200


def test_locked_tries_are_not_counted_and_other_emails_are_not_locked(client):
    make_user(client, "lock2@test.com", "right123")
    make_user(client, "lock3@test.com", "right123")
    for _ in range(config.LOGIN_MAX_FAILURES):
        login_raw(client, "lock2@test.com", "wrong")
    first = int(login_raw(client, "lock2@test.com", "wrong").headers["retry-after"])
    for _ in range(5):
        login_raw(client, "lock2@test.com", "wrong")           # hammering while locked
    assert int(login_raw(client, "lock2@test.com", "wrong").headers["retry-after"]) <= first
    assert login_raw(client, "lock3@test.com", "right123").status_code == 200   # somebody else is fine


def test_a_correct_login_clears_the_count(client):
    make_user(client, "lock4@test.com", "right123")
    for _ in range(config.LOGIN_MAX_FAILURES - 1):
        login_raw(client, "lock4@test.com", "wrong")
    assert login_raw(client, "lock4@test.com", "right123").status_code == 200
    for _ in range(config.LOGIN_MAX_FAILURES - 1):
        assert login_raw(client, "lock4@test.com", "wrong").status_code == 401   # not locked: the count started again


def test_unknown_emails_are_limited_too(client):
    for _ in range(config.LOGIN_MAX_FAILURES):
        assert login_raw(client, "nobody@test.com", "x").status_code == 401
    assert login_raw(client, "nobody@test.com", "x").status_code == 429       # no hint that the account does not exist


def test_wrong_current_password_in_change_password_is_limited(client):
    make_user(client, "lock5@test.com", "right123")
    h = bearer(login(client, "lock5@test.com", "right123")["token"])
    for _ in range(config.LOGIN_MAX_FAILURES):
        r = client.post("/api/v1/auth/change-password", headers=h, json={"current_password": "no", "new_password": "newpass1"})
        assert r.status_code == 400
    r = client.post("/api/v1/auth/change-password", headers=h, json={"current_password": "right123", "new_password": "newpass1"})
    assert r.status_code == 429


# ---------- access token, refresh token, logout ----------

def test_login_gives_both_tokens(client):
    make_user(client, "sess1@test.com", "right123")
    d = login(client, "sess1@test.com", "right123")
    assert d["token"] and d["refresh_token"] and d["refresh_token"] != d["token"]
    assert d["expires_in"] == config.ACCESS_MINUTES * 60
    assert client.get("/api/v1/auth/me", headers=bearer(d["token"])).json()["email"] == "sess1@test.com"


def test_refresh_gives_a_working_access_token(client):
    make_user(client, "sess2@test.com", "right123")
    d = login(client, "sess2@test.com", "right123")
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": d["refresh_token"]})
    assert r.status_code == 200, r.text
    assert client.get("/api/v1/auth/me", headers=bearer(r.json()["token"])).status_code == 200
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": "not-a-token"}).status_code == 401
    # the access token is not a refresh token
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": d["token"]}).status_code == 401


def test_an_expired_access_token_is_refused_and_refresh_renews_it(client, monkeypatch):
    make_user(client, "sess3@test.com", "right123")
    monkeypatch.setattr(config, "ACCESS_MINUTES", -1)
    d = login(client, "sess3@test.com", "right123")
    monkeypatch.undo()
    r = client.get("/api/v1/auth/me", headers=bearer(d["token"]))
    assert r.status_code == 401 and "expired" in r.json()["detail"]
    fresh = client.post("/api/v1/auth/refresh", json={"refresh_token": d["refresh_token"]}).json()["token"]
    assert client.get("/api/v1/auth/me", headers=bearer(fresh)).status_code == 200


def test_logout_ends_the_login_at_once(client):
    make_user(client, "sess4@test.com", "right123")
    d = login(client, "sess4@test.com", "right123")
    other = login(client, "sess4@test.com", "right123")        # a second phone / computer
    assert client.post("/api/v1/auth/logout", headers=bearer(d["token"]), json={"refresh_token": d["refresh_token"]}).status_code == 204
    assert client.get("/api/v1/auth/me", headers=bearer(d["token"])).status_code == 401       # access token dead now
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401
    assert client.get("/api/v1/auth/me", headers=bearer(other["token"])).status_code == 200   # the other login is untouched
    assert client.post("/api/v1/auth/logout", json={}).status_code == 204                      # nothing to end: still fine


def test_logout_works_with_only_the_refresh_token(client):
    make_user(client, "sess5@test.com", "right123")
    d = login(client, "sess5@test.com", "right123")
    assert client.post("/api/v1/auth/logout", json={"refresh_token": d["refresh_token"]}).status_code == 204
    assert client.get("/api/v1/auth/me", headers=bearer(d["token"])).status_code == 401


def test_changing_the_password_ends_the_other_logins_but_not_this_one(client):
    make_user(client, "sess6@test.com", "right123")
    here, elsewhere = login(client, "sess6@test.com", "right123"), login(client, "sess6@test.com", "right123")
    r = client.post("/api/v1/auth/change-password", headers=bearer(here["token"]),
                    json={"current_password": "right123", "new_password": "newpass1"})
    assert r.status_code == 204
    assert client.get("/api/v1/auth/me", headers=bearer(here["token"])).status_code == 200
    assert client.get("/api/v1/auth/me", headers=bearer(elsewhere["token"])).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": elsewhere["refresh_token"]}).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": here["refresh_token"]}).status_code == 200


def test_staff_resetting_a_password_or_disabling_an_account_ends_its_logins(client):
    uid = make_user(client, "sess7@test.com", "right123")
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    d = login(client, "sess7@test.com", "right123")
    assert client.patch(f"/api/v1/users/{uid}", headers=dev, json={"password": "another1"}).status_code == 200
    assert client.get("/api/v1/auth/me", headers=bearer(d["token"])).status_code == 401
    d = login(client, "sess7@test.com", "another1")
    assert client.patch(f"/api/v1/users/{uid}", headers=dev, json={"is_active": False}).status_code == 200
    assert client.get("/api/v1/auth/me", headers=bearer(d["token"])).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": d["refresh_token"]}).status_code == 401


def test_deleting_an_owner_removes_the_logins_too(client):
    make_user(client, "sess1@test.com", "right123")
    tech = bearer(login(client, "sess1@test.com", "right123")["token"])
    r = client.post("/api/v1/users", headers=tech, json={"email": "sessowner@test.com", "password": "own12345", "role": "owner"})
    assert r.status_code == 201, r.text
    owner = login(client, "sessowner@test.com", "own12345")
    assert client.delete(f"/api/v1/users/{r.json()['id']}", headers=tech).status_code == 204
    assert client.get("/api/v1/auth/me", headers=bearer(owner["token"])).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": owner["refresh_token"]}).status_code == 401


def test_a_token_without_a_session_is_refused(client):
    import jwt
    from datetime import datetime, timedelta, timezone
    make_user(client, "sess8@test.com", "right123")
    uid = login(client, "sess8@test.com", "right123")["user"]["id"]
    old_style = jwt.encode({"sub": str(uid), "role": "technician", "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
                           config.JWT_SECRET, algorithm="HS256")
    assert client.get("/api/v1/auth/me", headers=bearer(old_style)).status_code == 401


# ---------- pagination ----------

def test_lists_page_with_limit_offset_and_a_total(client):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    everyone = client.get("/api/v1/users", headers=dev)
    total = int(everyone.headers["x-total-count"])
    assert total == len(everyone.json()) and total >= 5
    page1 = client.get("/api/v1/users?limit=2", headers=dev)
    page2 = client.get("/api/v1/users?limit=2&offset=2", headers=dev)
    assert [u["id"] for u in page1.json()] == [u["id"] for u in everyone.json()[:2]]
    assert [u["id"] for u in page2.json()] == [u["id"] for u in everyone.json()[2:4]]
    assert page1.headers["x-total-count"] == page2.headers["x-total-count"] == str(total)
    assert client.get(f"/api/v1/users?offset={total}", headers=dev).json() == []


def test_bad_paging_values_are_refused(client):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    for q in ("limit=0", "limit=-1", "offset=-1", "limit=1000000", "limit=abc"):
        r = client.get(f"/api/v1/users?{q}", headers=dev)
        assert r.status_code == 422 and r.json()["code"] == "validation_error", q


def test_every_list_has_paging(client):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    for path in ("/api/v1/devices", "/api/v1/issues", "/api/v1/alerts", "/api/v1/firmware/builds"):
        r = client.get(path + "?limit=1", headers=dev)
        assert r.status_code == 200, (path, r.text)
        assert "x-total-count" in r.headers and len(r.json()) <= 1, path


# ---------- versioning ----------

def test_v1_and_the_old_paths_give_the_same_answers(client):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    for path in ("users", "devices", "issues", "auth/me"):
        new, old = client.get(f"/api/v1/{path}", headers=dev), client.get(f"/api/{path}", headers=dev)
        assert new.status_code == old.status_code == 200, path
        assert new.json() == old.json(), path
    assert client.get("/api/v1/health").json() == client.get("/api/health").json() == {"ok": True}


def test_controllers_keep_using_the_old_report_path(client):
    """Firmware in the field calls /api/device/report. It must keep working, and v1 must work too."""
    make_user(client, "sess1@test.com", "right123")
    tech = bearer(login(client, "sess1@test.com", "right123")["token"])
    r = client.post("/api/v1/users", headers=tech, json={"email": "verowner@test.com", "password": "own12345", "role": "owner"})
    assert r.status_code in (201, 409)
    owner_id = r.json().get("id") or next(u["id"] for u in client.get("/api/v1/users", headers=tech).json() if u["email"] == "verowner@test.com")
    r = client.post("/api/v1/devices", headers=tech, json={"device_id": "MC-AA0001", "owner_id": owner_id})
    assert r.status_code == 201, r.text
    hdr = {"X-Device-Id": "MC-AA0001", "X-Device-Key": r.json()["device_key"]}
    body = {"fw": "0.3.0", "motor": {"on": False, "mode": "AUTO", "reason": ""}, "thresholds": {"low": 25, "high": 95, "gmin": 15}, "sensors": []}
    assert client.post("/api/device/report", headers=hdr, json=body).status_code == 200
    assert client.post("/api/v1/device/report", headers=hdr, json=body).status_code == 200


def test_docs_list_only_the_versioned_paths(client):
    spec = client.get("/openapi.json").json()
    assert spec["paths"] and all(p.startswith("/api/v1/") for p in spec["paths"])
    assert "/api/v1/auth/login" in spec["paths"] and "/api/v1/auth/refresh" in spec["paths"]
    assert spec["info"]["version"] == "0.3.0" and "/api/v1" in spec["info"]["description"]
    assert client.get("/docs").status_code == 200


# ---------- errors ----------

def test_every_error_has_detail_code_and_status(client):
    dev = bearer(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    cases = [
        (client.get("/api/v1/no-such-page"), 404, "not_found"),
        (client.get("/api/v1/devices"), 401, "unauthorized"),
        (client.get("/api/v1/devices/MC-ZZZZZZ/commands", headers=dev), 404, "not_found"),
        (client.delete("/api/v1/auth/me"), 405, "method_not_allowed"),
        (login_raw(client, "dev@test.com", "wrong-password"), 401, "unauthorized"),
    ]
    for r, status, code in cases:
        body = r.json()
        assert r.status_code == status and body["status"] == status and body["code"] == code, r.text
        assert isinstance(body["detail"], str) and body["detail"]


def test_validation_errors_are_readable_and_do_not_echo_the_input(client):
    r = client.post("/api/v1/auth/login", json={"email": "someone@test.com", "password": 12345678})
    assert r.status_code == 422
    body = r.json()
    assert body["code"] == "validation_error" and "password" in body["detail"]
    assert body["errors"][0]["field"] == "password"
    assert "12345678" not in r.text and "someone@test.com" not in r.text


def test_an_unexpected_crash_gives_a_reference_and_hides_the_details(client):
    r = client.get("/api/v1/_boom")
    body = r.json()
    assert r.status_code == 500 and body["code"] == "server_error"
    assert body["reference"] in body["detail"]
    assert "secret detail" not in r.text and "RuntimeError" not in r.text
