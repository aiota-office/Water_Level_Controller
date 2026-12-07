"""0.7.0 features: tank forecast, pump health and smart fill, the control room, two-step login, the home page footer's
contact details and enquiries, step-by-step firmware updates, the AI helper (without calling Anthropic), and the
optional energy / flow meters.
Run from the backend folder:  python -m pytest -q tests/test_features.py
"""
import os
import tempfile
import time
import uuid
from datetime import timedelta

# Same temporary SQLite file as the other test files when they run in one go (settings are read once, on first import).
os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.mkdtemp(), 'test.db')}")
os.environ.setdefault("ADMIN_EMAIL", "dev@test.com")
os.environ.setdefault("ADMIN_PASSWORD", "devpass123")
for k in ("MQTT_HOST", "AIOTA_EMAIL", "SMTP_HOST", "TWILIO_SID", "FAST2SMS_KEY", "ANTHROPIC_API_KEY"):
    os.environ.setdefault(k, "")
os.environ.setdefault("FIRMWARE_AUTO_CHECK", "0")
os.environ.setdefault("EMAIL_VERIFY", "0")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import assistant, config, ratelimit, rollout, smart, totp  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.demo_history import make_history  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Alert, Device, FirmwareBuild, FirmwareTemplate, MeterSample, User, utcnow  # noqa: E402
from app.routers import firmware  # noqa: E402
from app.security import hash_secret  # noqa: E402

V1 = "/api/v1"
PW = "secret123"


@pytest.fixture(scope="module")
def client():
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


@pytest.fixture(autouse=True)
def fresh():
    ratelimit.reset_all()
    smart.clear_cache()
    yield
    ratelimit.reset_all()


def person(role, **extra):
    email = f"{role}-{uuid.uuid4().hex[:8]}@test.com"
    with SessionLocal() as db:
        u = User(email=email, password_hash=hash_secret(PW), name=role.title(), role=role, **extra)
        db.add(u)
        db.commit()
        return u.id, email


def H(client, email, role=None):
    r = client.post(f"{V1}/auth/login", json={"email": email, "password": PW, **({"role": role} if role else {})})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def site(owner_id, mc=None, history_days=0, wear=True, fw="0.3.13", **status):
    mc = mc or f"MC-{uuid.uuid4().hex[:6].upper()}"
    sn = "SN-" + mc[3:]
    with SessionLocal() as db:
        db.add(Device(device_id=mc, kind="motor", owner_id=owner_id, key_hash=hash_secret("devkey12345"), fw_version=fw,
                      last_seen=utcnow(), installed_at=utcnow() - timedelta(days=max(history_days, 1)), settings={},
                      status={"motor": {"on": False, "mode": "AUTO"}, "thresholds": {"low": 30, "high": 95, "gmin": 20},
                              "sensors": [{"id": sn, "type": "O", "level": 55, "flags": 0}], **status}))
        db.add(Device(device_id=sn, kind="sensor", tank_type="O", motor_ctrl_id=mc, owner_id=owner_id, settings={"capacity_l": 1000}, status={}))
        db.commit()
        if history_days:
            make_history(db, mc, sn, None, days=history_days, wear=wear)
    return mc


# ---------- forecast, pump health, smart fill ----------

def test_forecast_and_pump_health(client):
    oid, email = person("owner")
    mc = site(oid, history_days=21)
    r = client.get(f"{V1}/devices/{mc}/forecast", headers=H(client, email))
    assert r.status_code == 200, r.text
    f, p = r.json()["forecast"], r.json()["pump"]
    assert f["confidence"] == "high" and f["state"] == "using" and len(f["profile"]) == 24
    assert f["auto_start"] and f["low_at"] and f["litres_left"] == 550
    assert 6 <= f["busiest_hour"] <= 9 or 18 <= f["busiest_hour"] <= 21     # the made-up home is busiest mornings / evenings
    assert p["unit"] == "L/min" and p["runs"] >= 6 and p["score"] < 85 and p["status"] in ("watch", "check")
    # someone else can't see it
    _, other = person("owner")
    assert client.get(f"{V1}/devices/{mc}/forecast", headers=H(client, other)).status_code == 404


def test_healthy_pump_scores_high():
    oid, _ = person("owner")
    mc = site(oid, history_days=14, wear=False)
    with SessionLocal() as db:
        p = smart._pump_health(db, db.query(Device).filter_by(device_id=mc).one(), utcnow())
    assert p["status"] == "good" and p["score"] >= 85


def test_learning_without_history(client):
    oid, email = person("owner")
    mc = site(oid)
    r = client.get(f"{V1}/devices/{mc}/forecast", headers=H(client, email)).json()
    assert r["forecast"]["confidence"] == "none" and r["pump"]["status"] == "learning"


def test_smart_fill(client):
    oid, email = person("owner")
    mc = site(oid, history_days=14)
    h = H(client, email)
    assert client.put(f"{V1}/devices/{mc}/smart-fill", headers=h, json={"on": True}).status_code == 200   # 0.3.13 >= 0.3.9
    with SessionLocal() as db:
        dev = db.query(Device).filter_by(device_id=mc).one()
        f = smart._forecast(db, dev, utcnow())
        busy = f["busiest_hour"]
        # 30 minutes before the busiest hour, with the tank due to run low during it: fill
        from app.insights import IST, ist
        local = ist(utcnow()).replace(hour=busy, minute=0, second=0, microsecond=0) - timedelta(minutes=30)
        when = local - IST
        f2 = {**f, "low_at": (when + timedelta(minutes=50)).isoformat(), "smart_fill": {"on": True}, "motor_on": False, "why_no_auto": "", "level": 40}
        assert smart.smart_fill_due(dev, f2, when)
        assert not smart.smart_fill_due(dev, {**f2, "low_at": (when + timedelta(hours=5)).isoformat()}, when)   # runs low much later
        assert not smart.smart_fill_due(dev, f2, when - timedelta(hours=3))                                      # too early
        dev.settings = {**dev.settings, "smart_fill_last": when.isoformat()}
        assert not smart.smart_fill_due(dev, f2, when)                                                           # once a day


def test_smart_fill_needs_new_firmware(client):
    oid, email = person("owner")
    mc = site(oid, fw="0.3.8")
    assert client.put(f"{V1}/devices/{mc}/smart-fill", headers=H(client, email), json={"on": True}).status_code == 409


def test_pump_slow_alert():
    oid, _ = person("owner")
    mc = site(oid, history_days=21, wear=0.75)               # a badly worn pump
    with SessionLocal() as db:
        dev = db.query(Device).filter_by(device_id=mc).one()
        assert smart._pump_health(db, dev, utcnow())["status"] == "check"
        smart.check_pump_health(db)
        assert db.query(Alert).filter_by(controller_id=mc, kind="pump_slow").count() == 1


# ---------- control room ----------

def test_control_room(client):
    aid, aemail = person("admin")
    oid, oemail = person("owner")
    site(oid, history_days=8)
    r = client.get(f"{V1}/admin/live", headers=H(client, aemail, "admin"))
    assert r.status_code == 200, r.text
    j = r.json()
    assert {"totals", "sites", "watch", "feed"} <= set(j) and j["totals"]["sites"] >= 1
    assert client.get(f"{V1}/admin/live", headers=H(client, oemail)).status_code == 403


# ---------- two-step login ----------

def test_two_step_login(client):
    _, email = person("admin")
    h = H(client, email, "admin")
    setup = client.post(f"{V1}/auth/two-step/setup", headers=h).json()
    assert setup["uri"].startswith("otpauth://totp/JALOTA")
    assert client.post(f"{V1}/auth/two-step/enable", headers=h, json={"code": "000000"}).status_code == 400
    code = totp.code_at(setup["secret"], int(time.time() // 30))
    on = client.post(f"{V1}/auth/two-step/enable", headers=h, json={"code": code}).json()
    assert on["on"] and len(on["recovery_codes"]) == 8
    first = client.post(f"{V1}/auth/login", json={"email": email, "password": PW, "role": "admin"}).json()
    assert first["two_step"] and "token" not in first
    assert client.post(f"{V1}/auth/login/two-step", json={"ticket": first["ticket"], "code": code}).status_code == 401   # used once already
    assert client.post(f"{V1}/auth/login/two-step", json={"ticket": "nonsense", "code": "123456"}).status_code == 401
    ok = client.post(f"{V1}/auth/login/two-step", json={"ticket": first["ticket"], "code": on["recovery_codes"][0]})
    assert ok.status_code == 200 and ok.json()["user"]["two_step"]
    again = client.post(f"{V1}/auth/login/two-step", json={"ticket": first["ticket"], "code": on["recovery_codes"][0]})
    assert again.status_code == 401                                                                                   # a recovery code works once
    # wrong password can't turn it off; the right one can
    assert client.post(f"{V1}/auth/two-step/disable", headers=h, json={"password": "nope"}).status_code == 400
    assert client.post(f"{V1}/auth/two-step/disable", headers=h, json={"password": PW}).json() == {"on": False}
    assert "token" in client.post(f"{V1}/auth/login", json={"email": email, "password": PW, "role": "admin"}).json()


def test_admin_resets_someones_two_step(client):
    _, aemail = person("admin")
    uid, email = person("technician")
    h = H(client, email)
    s = client.post(f"{V1}/auth/two-step/setup", headers=h).json()
    client.post(f"{V1}/auth/two-step/enable", headers=h, json={"code": totp.code_at(s["secret"], int(time.time() // 30))})
    ha = H(client, aemail, "admin")
    assert client.get(f"{V1}/admin/users/{uid}", headers=ha).json()["user"]["two_step"]
    assert client.patch(f"{V1}/admin/users/{uid}", headers=ha, json={"reset_two_step": True}).status_code == 200
    assert "token" in client.post(f"{V1}/auth/login", json={"email": email, "password": PW}).json()


# ---------- footer: contact details and enquiries ----------

def test_contact_and_enquiries(client):
    _, aemail = person("admin")
    ha = H(client, aemail, "admin")
    assert client.put(f"{V1}/admin/settings", headers=ha, json={"contact": {"phone": "+91 90000 00000", "address": "Pune"}}).status_code == 200
    c = client.get(f"{V1}/public/contact").json()
    assert c["phone"] == "+91 90000 00000" and c["address"] == "Pune" and c["email"] == ""
    assert client.post(f"{V1}/public/enquiries", json={"name": "Ravi", "contact": "abc", "message": "How much is it?"}).status_code == 422
    assert client.post(f"{V1}/public/enquiries", json={"name": "Ravi", "contact": "98765 43210", "topic": "buy",
                                                       "message": "How much does JALOTA cost?"}).status_code == 201
    assert client.post(f"{V1}/public/enquiries", json={"name": "Bot", "contact": "x@y.com", "message": "buy cheap stuff now",
                                                       "website": "http://spam"}).json() == {"ok": True}
    rows = client.get(f"{V1}/admin/enquiries?status=new", headers=ha).json()
    mine = [r for r in rows if r["name"] == "Ravi"]
    assert mine and not [r for r in rows if r["name"] == "Bot"]
    assert any(a["kind"] == "enquiry" for a in client.get(f"{V1}/admin/overview", headers=ha).json()["attention"])
    assert client.patch(f"{V1}/admin/enquiries/{mine[0]['id']}", headers=ha, json={"status": "done", "note": "Called back"}).json()["status"] == "done"
    codes = [client.post(f"{V1}/public/enquiries", json={"name": "Ravi", "contact": "x@y.com", "message": "one more question"}).status_code
             for _ in range(6)]
    assert codes[-1] == 429


# ---------- step-by-step firmware updates ----------

def test_rollout(client, monkeypatch):
    _, demail = person("developer")
    oid, _ = person("owner")
    with SessionLocal() as db:
        firmware.ensure_builtin_templates(db)
        cur = db.query(FirmwareTemplate).filter_by(kind="motor", is_active=True).one()
        new = FirmwareTemplate(kind="motor", version="9.9.1", code=cur.code, sha=uuid.uuid4().hex, is_active=False)
        db.add(new)
        db.commit()
        new_id, old_version = new.id, cur.version
    mcs = [site(oid, fw=old_version) for _ in range(4)]
    failing = set()

    def fake_start(jobs, user_id, base_url):            # stands in for building and sending (no Arduino CLI here)
        with SessionLocal() as db:
            for build_id, device_id in jobs:
                b = db.get(FirmwareBuild, build_id)
                if device_id in failing:
                    b.ota_step, b.status, b.message = "rolled_back", "upload_failed", "went back by itself"
                else:
                    b.ota_step, b.status = "confirmed", "uploaded"
                    db.query(Device).filter_by(device_id=device_id).one().fw_version = b.fw_version
            db.commit()
    monkeypatch.setattr(rollout, "_start_updates", fake_start)
    h = H(client, demail)
    plan = client.post(f"{V1}/firmware/rollouts", headers=h, json={"template_id": new_id, "dry_run": True, "device_ids": mcs}).json()
    assert sorted(plan["targets"]) == sorted(mcs) and plan["first_group"] == 1
    r = client.post(f"{V1}/firmware/rollouts", headers=h, json={"template_id": new_id, "first_pct": 25, "soak_min": 5, "device_ids": mcs})
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    assert client.post(f"{V1}/firmware/rollouts", headers=h, json={"template_id": new_id, "device_ids": mcs}).status_code == 409
    with SessionLocal() as db:
        rollout.tick(db)
    v = next(x for x in client.get(f"{V1}/firmware/rollouts", headers=h).json() if x["id"] == rid)
    assert v["state"] == "watching" and v["counts"] == {"ok": 1, "waiting": 3}
    assert client.post(f"{V1}/firmware/rollouts/{rid}/continue", headers=h).status_code == 200
    with SessionLocal() as db:
        for d in db.query(Device).filter(Device.device_id.in_(mcs)):
            d.last_seen = utcnow()
        db.commit()
        rollout.tick(db)
    v = next(x for x in client.get(f"{V1}/firmware/rollouts", headers=h).json() if x["id"] == rid)
    assert v["state"] == "done" and v["counts"] == {"ok": 4}

    # a failure in the first group stops it there
    with SessionLocal() as db:
        for d in db.query(Device).filter(Device.device_id.in_(mcs)):
            d.fw_version, d.last_seen = old_version, utcnow()
        db.commit()
    failing.add(sorted(mcs)[0])
    r = client.post(f"{V1}/firmware/rollouts", headers=h, json={"template_id": new_id, "first_pct": 25, "soak_min": 5, "device_ids": mcs})
    with SessionLocal() as db:
        rollout.tick(db)
    v = next(x for x in client.get(f"{V1}/firmware/rollouts", headers=h).json() if x["id"] == r.json()["id"])
    assert v["state"] == "stopped" and "Nobody else was updated" in v["reason"] and v["counts"].get("skipped") == 3


# ---------- AI helper (Anthropic is not called) ----------

def test_assistant(client, monkeypatch):
    oid, email = person("owner", phone="9876543210")
    mc = site(oid, history_days=5)
    h = H(client, email)
    monkeypatch.setattr(config, "ANTHROPIC_API_KEY", "")
    monkeypatch.setattr(config, "ASSISTANT_PROVIDER", "builtin")
    assert client.get(f"{V1}/assistant/status", headers=h).json()["enabled"] is True      # the built-in helper needs no key
    r = client.post(f"{V1}/assistant/ask", headers=h, json={"device_id": mc, "question": "What are the tank levels?"})
    assert r.status_code == 200 and r.json()["model"] == "built-in helper" and r.json()["answer"]
    monkeypatch.setattr(config, "ASSISTANT_ENABLED", False)
    assert client.post(f"{V1}/assistant/ask", headers=h, json={"device_id": mc, "question": "Why?"}).status_code == 503
    monkeypatch.setattr(config, "ASSISTANT_ENABLED", True)
    monkeypatch.setattr(config, "ASSISTANT_PROVIDER", "auto")
    monkeypatch.setattr(config, "ANTHROPIC_API_KEY", "test-key")
    seen = {}

    def fake_ask(context, question, lang="en", db=None, dev=None):
        seen.update(context=context, question=question, lang=lang)
        return {"answer": "It started at 06:10 because the tank fell below 30%.", "model": config.ASSISTANT_MODEL}
    monkeypatch.setattr(assistant, "ask", fake_ask)
    r = client.post(f"{V1}/assistant/ask", headers=h, json={"device_id": mc.lower(), "question": "Why did it start?", "lang": "hi"})
    assert r.status_code == 200 and r.json()["answer"].startswith("It started")
    assert seen["lang"] == "hi" and mc in seen["context"] and "Motor ON/OFF" in seen["context"]
    assert "9876543210" not in seen["context"] and email not in seen["context"]          # no personal details are sent
    _, other = person("owner")
    assert client.post(f"{V1}/assistant/ask", headers=H(client, other), json={"device_id": mc, "question": "Why?"}).status_code == 404
    monkeypatch.setattr(assistant.daily, "max_failures", 1)
    assert client.post(f"{V1}/assistant/ask", headers=h, json={"device_id": mc, "question": "And now?"}).status_code == 429


# ---------- energy and flow meters ----------

def test_meters_and_voltage_alert(client):
    _, temail = person("technician")
    th = H(client, temail)
    r = client.post(f"{V1}/users", headers=th, json={"email": f"o-{uuid.uuid4().hex[:6]}@test.com", "password": PW, "role": "owner", "name": "O"})
    oid = r.json()["id"]
    mc = f"MC-MTR{uuid.uuid4().hex[:4].upper()}"
    key = client.post(f"{V1}/devices", headers=th, json={"device_id": mc, "owner_id": oid}).json()["device_key"]
    hdr = {"X-Device-Id": mc, "X-Device-Key": key}

    def report(on, kwh, litres, volts=230.0, bad=False):
        body = {"fw": "0.3.14", "motor": {"on": on}, "thresholds": {"low": 30, "high": 95, "gmin": 20, "vmin": 180, "vmax": 260},
                "sensors": [], "meter": {"ok": True, "v": volts, "a": 3.1 if on else 0, "w": 690 if on else 0, "kwh": kwh, "hz": 50, "pf": 0.9,
                                         "volt_bad": bad},
                "flow": {"lpm": 18.0 if on else 0, "litres": litres}}
        assert client.post("/api/device/report", headers=hdr, json=body).status_code == 200

    report(False, 10.0, 0)
    report(True, 10.0, 0)          # motor starts: a sample is kept
    report(False, 10.6, 540)       # and stops: another
    with SessionLocal() as db:
        assert db.query(MeterSample).filter_by(controller_id=mc).count() == 3
        dev = db.query(Device).filter_by(device_id=mc).one()
        assert dev.status["meter"]["v"] == 230.0 and dev.status["flow"]["litres"] == 540
    u = client.get(f"{V1}/devices/{mc}/usage", headers=th).json()["periods"]["today"]
    assert u["units"] == 0.6 and u["litres"] == 540 and u["measured"] == {"units": True, "litres": True}
    report(False, 10.6, 540, volts=172.0, bad=True)
    with SessionLocal() as db:
        a = db.query(Alert).filter_by(controller_id=mc, kind="voltage_bad", cleared_at=None).one()
        assert "172 V" in a.text
    report(False, 10.6, 540, volts=231.0, bad=False)
    with SessionLocal() as db:
        assert db.query(Alert).filter_by(controller_id=mc, kind="voltage_bad", cleared_at=None).count() == 0


def test_public_info(client):
    assert "public_url" in client.get(f"{V1}/public/info").json()


# ---------- review fixes: meter commands and example secrets ----------

def test_meter_commands_allowed_with_safe_values():
    from app.routers.devices import command_allowed
    for ok in ("SET METER ON", "set flow off", "SET VMIN 180", "SET AMAX 6.5", "SET DRYAMPS 2.0", "SET FLOWK 450", "SET VMAX 0"):
        assert command_allowed("technician", ok), ok
    for bad in ("SET VMIN 999", "SET FLOWK 0", "SET AMAX abc", "SET VMIN 180; REBOOT", "SET METER MAYBE", "SET AMAX -1"):
        assert not command_allowed("technician", bad), bad
    assert not command_allowed("owner", "SET VMIN 180")          # owners cannot change protection limits


def test_server_refuses_example_secrets(monkeypatch):
    from app import config, main
    monkeypatch.setattr(config, "ALLOW_INSECURE_DEFAULTS", False)
    monkeypatch.setattr(config, "JWT_SECRET", "dev-secret-change-me")
    with pytest.raises(RuntimeError):
        main.check_secrets()
    monkeypatch.setattr(config, "JWT_SECRET", "x" * 40)
    main.check_secrets()                                            # a long random secret is fine
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "ChangeMe123")
    assert config.weak_admin_password()
