"""Admin login: who may use it, accounts of every role, read-only "view as", the audit log, settings and the home page
figures, announcements, requests, backups and the overview pages.
Run from the backend folder:  python -m pytest -q tests/test_admin.py
"""
import os
import tempfile
import uuid

# Same temporary SQLite file as the other test files when they run in one go (settings are read once, on first import).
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

from app import ratelimit  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from app.security import hash_secret  # noqa: E402

DEV_EMAIL, DEV_PASSWORD = os.environ["ADMIN_EMAIL"], os.environ["ADMIN_PASSWORD"]
ADM_EMAIL, ADM_PASSWORD = "boss@test.com", "bosspass123"
V1 = "/api/v1"


@pytest.fixture(scope="module")
def client():
    with TestClient(app, raise_server_exceptions=False) as c:
        with SessionLocal() as db:
            if not db.query(User).filter(User.email == ADM_EMAIL).first():
                db.add(User(email=ADM_EMAIL, password_hash=hash_secret(ADM_PASSWORD), name="Boss", role="admin"))
                db.commit()
        yield c


@pytest.fixture(autouse=True)
def fresh_limits():
    ratelimit.reset_all()
    yield
    ratelimit.reset_all()


def uniq(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8]}@test.com"


def login(client, email, password, role=None):
    r = client.post(f"{V1}/auth/login", json={"email": email, "password": password, **({"role": role} if role else {})})
    assert r.status_code == 200, r.text
    return r.json()


def H(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def adm(client):
    return H(login(client, ADM_EMAIL, ADM_PASSWORD, role="admin")["token"])


def make(client, adm, role, **extra):
    email = uniq(role)
    r = client.post(f"{V1}/admin/users", headers=adm, json={"email": email, "password": "secret123", "name": role.title(),
                                                           "role": role, **extra})
    assert r.status_code == 201, r.text
    return r.json(), email


# ---------- who may use it ----------

def test_only_the_admin_gets_in(client, adm):
    tech, email = make(client, adm, "technician")
    t = H(login(client, email, "secret123")["token"])
    d = H(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    for headers in (t, d):
        assert client.get(f"{V1}/admin/overview", headers=headers).status_code == 403
        assert client.get(f"{V1}/admin/users", headers=headers).status_code == 403
    assert client.get(f"{V1}/admin/overview").status_code == 401
    r = client.get(f"{V1}/admin/overview", headers=adm)
    assert r.status_code == 200
    body = r.json()
    assert {"kpis", "attention", "series"} <= set(body)
    assert body["kpis"]["users"]["admin"] >= 1


def test_other_logins_cannot_see_or_change_an_admin(client, adm):
    d = H(login(client, DEV_EMAIL, DEV_PASSWORD)["token"])
    admin_id = client.get(f"{V1}/auth/me", headers=adm).json()["id"]
    assert all(u["role"] != "admin" for u in client.get(f"{V1}/users", headers=d).json())
    assert client.patch(f"{V1}/users/{admin_id}", headers=d, json={"password": "takeover123"}).status_code == 404
    assert client.patch(f"{V1}/users/{admin_id}", headers=d, json={"is_active": False}).status_code == 404
    assert client.post(f"{V1}/users", headers=d, json={"email": uniq("a"), "password": "secret123", "role": "admin"}).status_code == 403
    login(client, ADM_EMAIL, ADM_PASSWORD, role="admin")          # the admin is untouched


def test_admin_login_page_must_match(client):
    r = client.post(f"{V1}/auth/login", json={"email": ADM_EMAIL, "password": ADM_PASSWORD, "role": "developer"})
    assert r.status_code == 403
    assert "admin" in r.json()["detail"].lower()


def test_admin_can_use_staff_pages_but_not_owner_only_actions(client, adm):
    assert client.get(f"{V1}/map", headers=adm).status_code == 200
    assert client.get(f"{V1}/users", headers=adm).status_code == 200
    assert client.get(f"{V1}/alerts/status", headers=adm).status_code == 200
    assert client.post(f"{V1}/issues", headers=adm, json={"title": "Not for admins"}).status_code == 403
    assert client.get(f"{V1}/my-technician", headers=adm).status_code == 403


# ---------- accounts ----------

def test_create_owner_with_a_technician(client, adm):
    tech, tech_email = make(client, adm, "technician")
    owner, _ = make(client, adm, "owner", technician_id=tech["id"])
    assert owner["created_by_id"] == tech["id"] and owner["created_by"] == "Technician"
    t = H(login(client, tech_email, "secret123")["token"])
    assert any(u["id"] == owner["id"] for u in client.get(f"{V1}/users?role=owner", headers=t).json())
    bad = client.post(f"{V1}/admin/users", headers=adm, json={"email": uniq("o"), "password": "secret123", "role": "owner",
                                                              "technician_id": owner["id"]})
    assert bad.status_code == 400
    dup = client.post(f"{V1}/admin/users", headers=adm, json={"email": tech_email, "password": "secret123", "role": "supporter"})
    assert dup.status_code == 409


def test_list_filter_and_detail(client, adm):
    sup, email = make(client, adm, "supporter")
    r = client.get(f"{V1}/admin/users?role=supporter&q={email.split('@')[0]}", headers=adm)
    assert r.status_code == 200 and int(r.headers["X-Total-Count"]) == 1 and r.json()[0]["email"] == email
    d = client.get(f"{V1}/admin/users/{sup['id']}", headers=adm).json()
    assert d["user"]["role"] == "supporter" and "sessions" in d and "history" in d
    assert client.get(f"{V1}/admin/users/999999", headers=adm).status_code == 404


def test_role_swap_ends_logins_and_owner_stays_owner(client, adm):
    tech, email = make(client, adm, "technician")
    old = H(login(client, email, "secret123")["token"])
    r = client.patch(f"{V1}/admin/users/{tech['id']}", headers=adm, json={"role": "supporter"})
    assert r.status_code == 200 and r.json()["role"] == "supporter"
    assert client.get(f"{V1}/auth/me", headers=old).status_code == 401
    owner, _ = make(client, adm, "owner")
    assert client.patch(f"{V1}/admin/users/{owner['id']}", headers=adm, json={"role": "technician"}).status_code == 400


def test_the_last_admin_is_protected(client, adm):
    me = client.get(f"{V1}/auth/me", headers=adm).json()
    assert client.patch(f"{V1}/admin/users/{me['id']}", headers=adm, json={"is_active": False}).status_code == 400
    with SessionLocal() as db:
        others = db.query(User).filter(User.role == "admin", User.is_active.is_(True), User.id != me["id"]).count()
    if others == 0:
        assert client.patch(f"{V1}/admin/users/{me['id']}", headers=adm, json={"role": "developer"}).status_code == 400


def test_disable_password_reset_and_sign_out(client, adm):
    sup, email = make(client, adm, "supporter")
    t1 = H(login(client, email, "secret123")["token"])
    r = client.post(f"{V1}/admin/users/{sup['id']}/signout", headers=adm)
    assert r.status_code == 200 and r.json()["ended"] >= 1
    assert client.get(f"{V1}/auth/me", headers=t1).status_code == 401
    assert client.patch(f"{V1}/admin/users/{sup['id']}", headers=adm, json={"password": "newpass456"}).status_code == 200
    login(client, email, "newpass456")
    assert client.patch(f"{V1}/admin/users/{sup['id']}", headers=adm, json={"is_active": False}).status_code == 200
    assert client.post(f"{V1}/auth/login", json={"email": email, "password": "newpass456"}).status_code == 403


# ---------- view as a user (read-only) ----------

def test_view_as_is_read_only_and_never_ends_the_admins_login(client, adm):
    tech, _ = make(client, adm, "technician")
    r = client.post(f"{V1}/admin/users/{tech['id']}/view-as", headers=adm)
    assert r.status_code == 200
    view = H(r.json()["token"])
    me = client.get(f"{V1}/auth/me", headers=view).json()
    assert me["id"] == tech["id"] and me["role"] == "technician"
    assert client.get(f"{V1}/users", headers=view).status_code == 200
    w = client.patch(f"{V1}/auth/me", headers=view, json={"name": "Changed"})
    assert w.status_code == 403 and "read-only" in w.json()["detail"]
    assert client.get(f"{V1}/admin/overview", headers=view).status_code == 403
    client.post(f"{V1}/auth/logout", headers=view, json={})
    assert client.get(f"{V1}/admin/overview", headers=adm).status_code == 200     # the admin is still logged in
    admin_me = client.get(f"{V1}/auth/me", headers=adm).json()
    assert client.post(f"{V1}/admin/users/{admin_me['id']}/view-as", headers=adm).status_code == 400


def test_view_ends_with_the_admins_login(client):
    a = login(client, ADM_EMAIL, ADM_PASSWORD, role="admin")
    sup = client.post(f"{V1}/admin/users", headers=H(a["token"]),
                      json={"email": uniq("s"), "password": "secret123", "role": "supporter"}).json()
    view = H(client.post(f"{V1}/admin/users/{sup['id']}/view-as", headers=H(a["token"])).json()["token"])
    assert client.get(f"{V1}/auth/me", headers=view).status_code == 200
    client.post(f"{V1}/auth/logout", headers=H(a["token"]), json={"refresh_token": a["refresh_token"]})
    assert client.get(f"{V1}/auth/me", headers=view).status_code == 401


# ---------- audit log ----------

def test_audit_log_records_changes_and_logins(client, adm):
    tech, email = make(client, adm, "technician")
    client.post(f"{V1}/auth/login", json={"email": email, "password": "wrong-password"})
    t = H(login(client, email, "secret123")["token"])
    owner = client.post(f"{V1}/users", headers=t, json={"email": uniq("own"), "password": "secret123", "role": "owner"}).json()
    rows = client.get(f"{V1}/admin/audit?days=1&limit=200", headers=adm).json()
    actions = [(e["action"], e["actor_name"], e["ok"]) for e in rows]
    assert ("Created an account", ADM_EMAIL, True) in actions
    assert ("Failed login", email, False) in actions
    assert ("Logged in", email, True) in actions
    assert any(e["action"] == "Created an account" and e["actor_role"] == "technician" for e in rows)
    mine = client.get(f"{V1}/admin/audit?target_type=user&target_id={tech['id']}", headers=adm).json()
    assert mine and all(e["target_id"] == str(tech["id"]) for e in mine)
    failed = client.get(f"{V1}/admin/audit?result=failed", headers=adm).json()
    assert failed and all(not e["ok"] for e in failed)
    assert "secret123" not in str(rows) and "wrong-password" not in str(rows)
    assert owner["role"] == "owner"


# ---------- settings, home page figures, announcements ----------

def test_settings_drive_the_home_page_figures(client, adm):
    before = client.get(f"{V1}/public/figures").json()
    if not before.get("configured"):
        assert before == {"configured": False}
    r = client.put(f"{V1}/admin/settings", headers=adm, json={
        "figures": {"sample": False, "installations_auto": False, "installations": 321, "water_million_litres": 3.5, "energy_kwh": 41000},
        "pump": {"power_kw": 1.1, "flow_lph": 2000}})
    assert r.status_code == 200 and r.json()["pump"]["power_kw"] == 1.1
    f = client.get(f"{V1}/public/figures").json()
    assert f == {"configured": True, "sample": False, "installations": 321, "water_million_litres": 3.5, "energy_kwh": 41000}
    client.put(f"{V1}/admin/settings", headers=adm, json={"figures": {"sample": True, "installations_auto": True}})
    assert isinstance(client.get(f"{V1}/public/figures").json()["installations"], int)
    assert client.put(f"{V1}/admin/settings", headers=adm, json={"pump": {"power_kw": -1, "flow_lph": 10}}).status_code == 422


def test_announcements_reach_the_chosen_logins(client, adm):
    tech, tech_email = make(client, adm, "technician")
    owner, owner_email = make(client, adm, "owner", technician_id=tech["id"])
    a = client.post(f"{V1}/admin/announcements", headers=adm, json={"text": "Server maintenance tonight", "level": "warning",
                                                                    "roles": ["technician"]})
    assert a.status_code == 201
    t = H(login(client, tech_email, "secret123")["token"])
    o = H(login(client, owner_email, "secret123")["token"])
    assert any(x["id"] == a.json()["id"] for x in client.get(f"{V1}/announcements", headers=t).json())
    assert not any(x["id"] == a.json()["id"] for x in client.get(f"{V1}/announcements", headers=o).json())
    off = client.patch(f"{V1}/admin/announcements/{a.json()['id']}", headers=adm,
                       json={"text": "Server maintenance tonight", "level": "warning", "roles": ["technician"], "active": False})
    assert off.status_code == 200
    assert not any(x["id"] == a.json()["id"] for x in client.get(f"{V1}/announcements", headers=t).json())
    assert client.delete(f"{V1}/admin/announcements/{a.json()['id']}", headers=adm).status_code == 204


# ---------- requests ----------

def test_requests_can_be_handed_over(client, adm):
    tech, _ = make(client, adm, "technician")
    tech2, _ = make(client, adm, "technician")
    sup, _ = make(client, adm, "supporter")
    owner, owner_email = make(client, adm, "owner", technician_id=tech["id"])
    o = H(login(client, owner_email, "secret123")["token"])
    issue = client.post(f"{V1}/issues", headers=o, json={"title": "Pump trips"}).json()
    r = client.patch(f"{V1}/admin/requests/{issue['id']}", headers=adm,
                     json={"technician_id": tech2["id"], "supporter_id": sup["id"], "status": "escalated"})
    assert r.status_code == 200
    row = next(x for x in client.get(f"{V1}/admin/requests?status=active&limit=500", headers=adm).json() if x["id"] == issue["id"])
    assert row["technician_id"] == tech2["id"] and row["supporter_id"] == sup["id"] and row["status"] == "escalated"
    assert row["waiting_hours"] is not None
    assert client.patch(f"{V1}/admin/requests/{issue['id']}", headers=adm, json={"supporter_id": tech["id"]}).status_code == 400
    assert client.patch(f"{V1}/issues/{issue['id']}", headers=adm, json={"status": "resolved"}).status_code == 200


# ---------- backups ----------

def test_backups(client, adm):
    r = client.post(f"{V1}/admin/backups", headers=adm)
    assert r.status_code == 201, r.text
    name = r.json()["name"]
    assert any(b["name"] == name for b in r.json()["backups"])
    dl = client.get(f"{V1}/admin/backups/{name}", headers=adm)
    assert dl.status_code == 200 and dl.content[:15] == b"SQLite format 3"
    for bad in ("..%2Ftest.db", "test.db", "jalota-1.db"):
        assert client.get(f"{V1}/admin/backups/{bad}", headers=adm).status_code == 404
    assert any(e["action"] == "Downloaded a database backup" for e in client.get(f"{V1}/admin/audit", headers=adm).json())


# ---------- the read-only pages answer ----------

@pytest.mark.parametrize("path", ["/admin/devices", "/admin/devices?state=stock", "/admin/alerts", "/admin/alerts/summary",
                                  "/admin/firmware", "/admin/reports?months=6", "/admin/health", "/admin/stock",
                                  "/admin/settings", "/admin/announcements", "/admin/requests"])
def test_pages_answer(client, adm, path):
    r = client.get(V1 + path, headers=adm)
    assert r.status_code == 200, r.text


def test_reports_shape(client, adm):
    r = client.get(f"{V1}/admin/reports?months=3", headers=adm).json()
    assert len(r["months"]) == 3 and {"installations", "motor_hours", "water_kl", "energy_kwh"} <= set(r["months"][0])
    assert "per_technician" in r and "totals" in r
