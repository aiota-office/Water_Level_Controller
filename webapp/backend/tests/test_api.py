"""End-to-end check of the API on a temporary SQLite file (no PostgreSQL needed).
Run from the backend folder:  python -m pytest -q
"""
import os
import tempfile

_db_file = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["DATABASE_URL"] = f"sqlite:///{_db_file}"
os.environ["ADMIN_EMAIL"] = "dev@test.com"
os.environ["ADMIN_PASSWORD"] = "devpass123"
os.environ["FIRMWARE_AUTO_CHECK"] = "0"  # no real compiles during tests
os.environ["MQTT_HOST"] = ""             # never connect to the real broker from .env during tests
os.environ["AIOTA_EMAIL"] = ""           # ... nor sign in to AIOTA
os.environ["SMTP_HOST"] = ""             # alerts: never send real email / SMS from tests
os.environ["EMAIL_VERIFY"] = "0"         # creating users in tests needs no emailed code (one test turns it on)
os.environ["TWILIO_SID"] = ""
os.environ["FAST2SMS_KEY"] = ""

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def login(client, email, password):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_full_flow(client):
    dev = login(client, "dev@test.com", "devpass123")
    assert client.post("/api/auth/login", json={"email": "dev@test.com", "password": "bad"}).status_code == 401

    # Developer creates a technician and a supporter
    r = client.post("/api/users", headers=dev, json={"email": "tech@test.com", "password": "tech123", "role": "technician"})
    assert r.status_code == 201, r.text
    r = client.post("/api/users", headers=dev, json={"email": "sup@test.com", "password": "sup123", "role": "supporter"})
    assert r.status_code == 201
    tech = login(client, "tech@test.com", "tech123")
    sup = login(client, "sup@test.com", "sup123")

    # Technician creates the owner; technician cannot create staff
    assert client.post("/api/users", headers=tech, json={"email": "x@test.com", "password": "xxxxxx", "role": "supporter"}).status_code == 403
    r = client.post("/api/users", headers=tech, json={"email": "owner@test.com", "password": "own123", "role": "owner", "name": "Ravi"})
    assert r.status_code == 201
    owner_id = r.json()["id"]
    owner = login(client, "owner@test.com", "own123")

    # Technician registers the motor controller and overhead sensor for the owner
    r = client.post("/api/devices", headers=tech, json={"device_id": "MC-E5965C", "owner_id": owner_id})
    assert r.status_code == 201, r.text
    key = r.json()["device_key"]
    assert key and r.json()["kind"] == "motor"
    r = client.post("/api/devices", headers=tech, json={"device_id": "SN-E584F4", "tank_type": "O", "motor_ctrl_id": "MC-E5965C", "owner_id": owner_id})
    assert r.status_code == 201

    # Wrong key is refused
    hdr_bad = {"X-Device-Id": "MC-E5965C", "X-Device-Key": "wrong"}
    body = {
        "fw": "0.2.0", "motor": {"on": False, "mode": "AUTO", "reason": ""},
        "thresholds": {"low": 25, "high": 95, "gmin": 15},
        "sensors": [{"id": "SN-E584F4", "type": "O", "seq": 1, "level": 40.5, "distance_mm": 900, "rssi": -53}],
    }
    assert client.post("/api/device/report", headers=hdr_bad, json=body).status_code == 401

    hdr = {"X-Device-Id": "MC-E5965C", "X-Device-Key": key}
    r = client.post("/api/device/report", headers=hdr, json=body)
    assert r.status_code == 200, r.text
    assert r.json()["commands"] == []

    # Technician sets threshold over Wi-Fi; owner can only switch the motor
    r = client.post("/api/devices/MC-E5965C/commands", headers=tech, json={"text": "SET LOW 30"})
    assert r.status_code == 201
    assert client.post("/api/devices/MC-E5965C/commands", headers=owner, json={"text": "SET LOW 10"}).status_code == 403
    assert client.post("/api/devices/MC-E5965C/commands", headers=owner, json={"text": "motor on"}).status_code == 201

    # Owner adds a schedule -> SCHED CLEAR + SCHED ADD queued
    r = client.post("/api/devices/MC-E5965C/schedules", headers=owner, json={"on_time": "06:00", "off_time": "06:30"})
    assert r.status_code == 201, r.text
    assert client.post("/api/devices/MC-E5965C/schedules", headers=owner, json={"on_time": "6:00", "off_time": "06:30"}).status_code == 422

    # Next report receives the commands, motor turned ON
    body["motor"] = {"on": True, "mode": "MANUAL", "reason": "manual ON"}
    body["sensors"][0].update(seq=2, level=45.0)
    r = client.post("/api/device/report", headers=hdr, json=body)
    cmds = r.json()["commands"]
    assert [c["cmd"] for c in cmds] == ["SET LOW 30", "MOTOR ON", "SCHED CLEAR", "SCHED ADD 06:00 06:30"]

    # Controller acknowledges them
    body["acks"] = [{"id": c["id"], "ok": True, "result": "OK"} for c in cmds]
    body["sensors"][0].update(seq=2)  # same packet again -> no new reading
    client.post("/api/device/report", headers=hdr, json=body)
    done = client.get("/api/devices/MC-E5965C/commands", headers=tech).json()
    assert all(c["status"] == "done" for c in done)

    readings = client.get("/api/devices/MC-E5965C/readings", headers=owner).json()
    assert [x["level"] for x in readings] == [40.5, 45.0]
    events = client.get("/api/devices/MC-E5965C/events", headers=owner).json()
    assert len(events) == 2 and events[-1]["motor_on"] is True

    devs = client.get("/api/devices", headers=owner).json()
    assert {d["device_id"] for d in devs} == {"MC-E5965C", "SN-E584F4"}
    assert next(d for d in devs if d["device_id"] == "MC-E5965C")["online"] is True

    # Issue: owner raises -> technician escalates -> supporter resolves
    r = client.post("/api/issues", headers=owner, json={"title": "Motor not starting", "controller_id": "MC-E5965C"})
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    assert client.post(f"/api/issues/{iid}/notes", headers=tech, json={"text": "Checking relay"}).status_code == 201
    assert client.patch(f"/api/issues/{iid}", headers=tech, json={"status": "escalated"}).status_code == 200
    assert client.patch(f"/api/issues/{iid}", headers=owner, json={"status": "escalated"}).status_code == 403
    r = client.patch(f"/api/issues/{iid}", headers=sup, json={"status": "resolved"})
    assert r.json()["status"] == "resolved"
    assert len(r.json()["notes"]) == 1

    # Analytics
    s = client.get("/api/stats", headers=owner).json()
    assert s["devices"]["motor_controllers"] == 1
    assert s["motor"]["MC-E5965C"]["starts_today"] == 1
    assert client.get("/api/stats", headers=dev).json()["accounts"]["owner"] == 1


def test_role_logins_firmware_and_analytics(client):
    dev = login(client, "dev@test.com", "devpass123")
    # Each role has its own login page: the wrong page is refused with a hint
    r = client.post("/api/auth/login", json={"email": "dev@test.com", "password": "devpass123", "role": "owner"})
    assert r.status_code == 403 and "Developer login" in r.json()["detail"]
    r = client.post("/api/auth/login", json={"email": "dev@test.com", "password": "devpass123", "role": "developer"})
    assert r.status_code == 200

    # Developer: next free ID -> code generated with the ID filled in -> upload recorded
    nid = client.get("/api/firmware/next-id?kind=motor", headers=dev).json()["device_id"]
    assert nid == "MC-000001"
    r = client.post("/api/firmware/generate", headers=dev, json={"kind": "motor", "device_id": nid})
    assert r.status_code == 200, r.text
    assert f'#define DEVICE_ID   "{nid}"' in r.json()["code"]
    bid = r.json()["build"]["id"]
    r = client.post(f"/api/firmware/builds/{bid}/result", headers=dev, json={"ok": True, "message": "flashed"})
    assert r.json()["status"] == "uploaded"
    progs = client.get("/api/firmware/devices", headers=dev).json()
    assert progs[0]["device_id"] == nid and progs[0]["status"].startswith("Programmed")
    assert client.get("/api/firmware/next-id?kind=motor", headers=dev).json()["device_id"] == "MC-000002"

    # Technician registers the programmed device -> claims it and gets a key
    tech = login(client, "tech@test.com", "tech123")
    assert client.get("/api/firmware/builds", headers=tech).status_code == 403
    owner_id = next(u["id"] for u in client.get("/api/users?role=owner", headers=tech).json())
    r = client.post("/api/devices", headers=tech, json={"device_id": nid, "owner_id": owner_id})
    assert r.status_code == 201, r.text
    assert r.json()["device_key"]
    assert client.get("/api/firmware/devices", headers=dev).json()[0]["status"] == "Assigned"

    # Technician raises a request straight to a supporter
    r = client.post("/api/issues", headers=tech, json={"title": "Sensor not linking", "owner_id": owner_id, "controller_id": nid})
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "escalated" and r.json()["raised_by_role"] == "technician"
    sup = login(client, "sup@test.com", "sup123")
    client.patch(f"/api/issues/{r.json()['id']}", headers=sup, json={"status": "resolved"})

    # Analytics for every role
    owner = login(client, "owner@test.com", "own123")
    a = client.get("/api/analytics?controller=MC-E5965C&days=7", headers=owner).json()
    assert len(a["run_per_day"]) == 7 and a["total_starts"] == 1
    a = client.get("/api/analytics", headers=tech).json()
    assert len(a["installations_per_month"]) == 12 and a["alerts_per_user"]
    a = client.get("/api/analytics", headers=sup).json()
    assert a["requests"]["resolved"] == 2 and a["avg_resolve_hours"] is not None
    a = client.get("/api/analytics", headers=dev).json()
    assert a["builds"]["uploaded"] == 1 and a["programmed_this_week"]["motor"] == 1


def test_firmware_library(client):
    dev = login(client, "dev@test.com", "devpass123")
    lib = client.get("/api/firmware/templates?kind=sensor", headers=dev).json()
    assert len(lib) == 1 and lib[0]["is_active"] and lib[0]["source"] == "built-in"
    v1 = lib[0]
    code = client.get(f"/api/firmware/templates/{v1['id']}/code", headers=dev).text

    # Not an acceptable sketch / wrong device type / same version with other code
    bad = client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": "void setup(){} void loop(){} // no id line here at all"})
    assert bad.status_code == 400 and "DEVICE_ID" in bad.json()["detail"]
    motor_code = client.get("/api/firmware/templates?kind=motor", headers=dev).json()[0]["id"]
    motor_src = client.get(f"/api/firmware/templates/{motor_code}/code", headers=dev).text
    assert client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": motor_src}).status_code == 400
    clash = client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": code + "\n// tweak\n"})
    assert clash.status_code == 409 and "FW_VERSION" in clash.json()["detail"]
    assert client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": code}).status_code == 409

    # A new version, made active: new builds use it
    v2_code = code.replace(f'#define FW_VERSION  "{v1["version"]}"', '#define FW_VERSION  "9.9.9"') + "\n// faster sleep\n"
    r = client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": v2_code, "notes": "Faster", "activate": True})
    assert r.status_code == 201, r.text
    v2 = r.json()
    assert v2["version"] == "9.9.9" and v2["is_active"]
    d = client.get(f"/api/firmware/templates/{v2['id']}/diff?against={v1['id']}", headers=dev).json()
    assert d["added"] >= 2 and d["removed"] >= 1
    g = client.post("/api/firmware/generate", headers=dev, json={"kind": "sensor", "device_id": "SN-LIB001"}).json()
    assert g["build"]["fw_version"] == "9.9.9" and g["build"]["template_id"] == v2["id"]
    assert '#define DEVICE_ID   "SN-LIB001"' in g["code"]

    # Rollback: v1 active again
    assert client.post(f"/api/firmware/templates/{v1['id']}/activate", headers=dev).json()["is_active"]

    # The developer can delete any version except the last one
    v3_code = code.replace(f'#define FW_VERSION  "{v1["version"]}"', '#define FW_VERSION  "9.9.10"') + "\n// third\n"
    v3 = client.post("/api/firmware/templates", headers=dev, json={"kind": "sensor", "code": v3_code}).json()
    # ... a version boards were built from: the build record stays, with its version number
    assert client.delete(f"/api/firmware/templates/{v2['id']}", headers=dev).status_code == 204
    kept = next(b for b in client.get("/api/firmware/builds", headers=dev).json() if b["device_id"] == "SN-LIB001")
    assert kept["fw_version"] == "9.9.9" and kept["template_id"] is None
    # ... the active (and built-in) one: the newest remaining version takes over
    assert client.delete(f"/api/firmware/templates/{v1['id']}", headers=dev).status_code == 204
    left = client.get("/api/firmware/templates?kind=sensor", headers=dev).json()
    assert [t["id"] for t in left] == [v3["id"]] and left[0]["is_active"]
    # ... but not the only one left
    assert client.delete(f"/api/firmware/templates/{v3['id']}", headers=dev).status_code == 400


def test_fast_sensor_readings_are_thinned(client):
    """Sensors now send a reading about every 1.5 s while the water moves; only real changes (or one a minute) are kept."""
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "fast1@test.com", "password": "fast1234", "role": "owner", "name": "Fast"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-FAST01", "owner_id": oid}).json()["device_key"]
    client.post("/api/devices", headers=tech, json={"device_id": "SN-FAST01", "tank_type": "O", "motor_ctrl_id": "MC-FAST01", "owner_id": oid})
    hdr = {"X-Device-Id": "MC-FAST01", "X-Device-Key": key}

    def report(seq, level, flags=0):
        client.post("/api/device/report", headers=hdr,
                    json={"motor": {"on": False}, "sensors": [{"id": "SN-FAST01", "type": "O", "seq": seq, "level": level, "flags": flags}]})

    report(1, 50.0)
    report(2, 50.2)          # the same level, a moment later: not stored
    report(3, 50.3)          # still the same
    report(4, 51.0)          # moved by more than 0.5: stored
    report(5, 51.0, flags=1)  # a new flag: stored
    levels = [r["level"] for r in client.get("/api/devices/MC-FAST01/readings", headers=tech).json()]
    assert levels == [50.0, 51.0, 51.0]
    # the live list for one user's devices, and asking for it makes the controller report faster
    mine = client.get(f"/api/devices?owner_id={oid}&watch=1", headers=tech).json()
    assert {d["device_id"] for d in mine} == {"MC-FAST01", "SN-FAST01"}
    r = client.post("/api/device/report", headers=hdr, json={"motor": {"on": False}, "sensors": []})
    assert r.json()["interval_s"] == 5


def test_email_code_before_creating_a_user(client, monkeypatch):
    """With email set up, a technician must verify the user's email with a 6-digit code before the account is created."""
    import re

    from app import alerts, config

    tech = login(client, "tech@test.com", "tech123")
    assert client.get("/api/users/email-verification", headers=tech).json() == {"required": False, "sender": ""}   # no SMTP in tests

    sent = []
    monkeypatch.setattr(config, "EMAIL_VERIFY", True)
    monkeypatch.setattr(config, "SMTP_HOST", "smtp.test")
    monkeypatch.setattr(config, "SMTP_FROM", "testaiota80@example.test")
    monkeypatch.setattr(alerts, "_send_email", lambda to, subject, body: sent.append((to, subject, body)) or "sent")
    info = client.get("/api/users/email-verification", headers=tech).json()
    assert info == {"required": True, "sender": "testaiota80@example.test"}

    new = {"email": "otp1@test.com", "password": "otp12345", "name": "Otp", "role": "owner"}
    assert client.post("/api/users", headers=tech, json=new).status_code == 400            # not verified yet
    r = client.post("/api/users/email-code", headers=tech, json={"email": "otp1@test.com"})
    assert r.status_code == 200 and sent[-1][0] == "otp1@test.com"
    code = re.search(r"\b(\d{6})\b", sent[-1][1]).group(1)
    assert client.post("/api/users/email-code", headers=tech, json={"email": "otp1@test.com"}).status_code == 429   # too soon
    assert client.post("/api/users/verify-email", headers=tech, json={"email": "otp1@test.com", "code": "000000" if code != "000000" else "111111"}).status_code == 400
    assert client.post("/api/users", headers=tech, json=new).status_code == 400            # a wrong code verifies nothing
    assert client.post("/api/users/verify-email", headers=tech, json={"email": "otp1@test.com", "code": code}).json() == {"verified": True}
    assert client.post("/api/users", headers=tech, json={**new, "email": "other@test.com"}).status_code == 400   # only that address
    assert client.post("/api/users", headers=tech, json=new).status_code == 201
    assert client.post("/api/users/email-code", headers=tech, json={"email": "otp1@test.com"}).status_code == 409   # already an account
    # five wrong tries lock a code
    client.post("/api/users/email-code", headers=tech, json={"email": "otp2@test.com"})
    good = re.search(r"\b(\d{6})\b", sent[-1][1]).group(1)
    bad = "000000" if good != "000000" else "111111"
    for _ in range(5):
        client.post("/api/users/verify-email", headers=tech, json={"email": "otp2@test.com", "code": bad})
    assert client.post("/api/users/verify-email", headers=tech, json={"email": "otp2@test.com", "code": good}).status_code == 400
    # a failing mail server is reported, not hidden
    monkeypatch.setattr(alerts, "_send_email", lambda to, subject, body: "failed: auth")
    assert client.post("/api/users/email-code", headers=tech, json={"email": "otp3@test.com"}).status_code == 502


def test_available_devices_list(client):
    """'Add or correct a device' offers the boards the Developer programmed that nobody has yet."""
    from app.db import SessionLocal
    from app.models import Device, utcnow

    tech = login(client, "tech@test.com", "tech123")
    with SessionLocal() as db:
        db.add(Device(device_id="SN-FREE01", kind="sensor", programmed_at=utcnow(), fw_version="0.3.5", settings={}, status={}))
        db.add(Device(device_id="MC-FREE01", kind="motor", programmed_at=utcnow(), settings={}, status={}))
        db.commit()
    ids = {d["device_id"]: d["kind"] for d in client.get("/api/devices/available", headers=tech).json()}
    assert ids.get("SN-FREE01") == "sensor" and ids.get("MC-FREE01") == "motor"
    # once a technician adds one to a user it leaves the list
    oid = client.post("/api/users", headers=tech, json={"email": "free1@test.com", "password": "free1234", "role": "owner"}).json()["id"]
    assert client.post("/api/devices", headers=tech, json={"device_id": "MC-FREE01", "owner_id": oid}).status_code == 201
    ids = [d["device_id"] for d in client.get("/api/devices/available", headers=tech).json()]
    assert "MC-FREE01" not in ids and "SN-FREE01" in ids
    owner = login(client, "free1@test.com", "free1234")
    assert client.get("/api/devices/available", headers=owner).status_code == 403


def test_deletes(client):
    dev = login(client, "dev@test.com", "devpass123")
    tech = login(client, "tech@test.com", "tech123")
    sup = login(client, "sup@test.com", "sup123")
    # An owner with a controller, a sensor, a schedule and a request
    r = client.post("/api/users", headers=tech, json={"email": "gone@test.com", "password": "gone123", "role": "owner", "name": "Gone"})
    oid = r.json()["id"]
    gone = login(client, "gone@test.com", "gone123")
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-DEL001", "owner_id": oid}).json()["device_key"]
    client.post("/api/devices", headers=tech, json={"device_id": "SN-DEL001", "tank_type": "O", "motor_ctrl_id": "MC-DEL001", "owner_id": oid})
    client.post("/api/device/report", headers={"X-Device-Id": "MC-DEL001", "X-Device-Key": key},
                json={"motor": {"on": False}, "sensors": [{"id": "SN-DEL001", "type": "O", "seq": 1, "level": 50}]})
    client.post("/api/devices/MC-DEL001/schedules", headers=gone, json={"on_time": "06:00", "off_time": "06:30"})
    iid = client.post("/api/issues", headers=gone, json={"title": "Leak", "controller_id": "MC-DEL001"}).json()["id"]

    # Requests: another technician can't see it; the owner can delete their own
    assert client.delete(f"/api/issues/{iid}", headers=gone).status_code == 204
    assert client.get("/api/issues", headers=gone).json() == []

    # Deleting the user frees the devices with their history wiped
    assert client.delete(f"/api/users/{oid}", headers=gone).status_code == 403
    assert client.delete(f"/api/users/{oid}", headers=tech).status_code == 204
    assert client.post("/api/auth/login", json={"email": "gone@test.com", "password": "gone123"}).status_code == 401
    pool = {d["device_id"]: d for d in client.get("/api/firmware/devices", headers=dev).json()}
    assert pool["MC-DEL001"]["status"].startswith("Programmed") and pool["MC-DEL001"]["owner_id"] is None
    # ...so the next technician can register it for someone else, with a fresh key and no old readings
    r = client.post("/api/users", headers=tech, json={"email": "next@test.com", "password": "next123", "role": "owner"})
    nid = r.json()["id"]
    r = client.post("/api/devices", headers=tech, json={"device_id": "MC-DEL001", "owner_id": nid})
    assert r.status_code == 201 and r.json()["device_key"]
    assert client.get("/api/devices/MC-DEL001/readings", headers=tech).json() == []
    assert client.get("/api/devices/MC-DEL001/schedules", headers=tech).json() == []

    # Devices: developer can't delete one a user has; technician can; developer can delete a free one
    assert client.delete("/api/devices/MC-DEL001", headers=dev).status_code == 400
    assert client.delete("/api/devices/MC-DEL001", headers=tech).status_code == 204
    assert client.get("/api/devices/MC-DEL001", headers=tech).status_code == 404
    assert client.delete("/api/devices/SN-DEL001", headers=dev).status_code == 204
    assert client.delete("/api/devices/SN-NOPE01", headers=sup).status_code == 404
    # Starter commands are allowed for staff
    assert client.post("/api/devices", headers=tech, json={"device_id": "MC-DEL002", "owner_id": nid}).status_code == 201
    assert client.post("/api/devices/MC-DEL002/commands", headers=tech, json={"text": "SET MOTORTYPE STARTER"}).status_code == 201
    assert client.post("/api/devices/MC-DEL002/commands", headers=tech, json={"text": "SET PULSE 800"}).status_code == 201


def test_owner_live(client):
    tech = login(client, "tech@test.com", "tech123")
    r = client.post("/api/users", headers=tech, json={"email": "live@test.com", "password": "live123", "role": "owner"})
    oid = r.json()["id"]
    owner = login(client, "live@test.com", "live123")
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-LIVE01", "owner_id": oid}).json()["device_key"]
    hdr = {"X-Device-Id": "MC-LIVE01", "X-Device-Key": key}
    body = {"fw": "0.2.4", "motor": {"on": False, "mode": "AUTO", "last_event": "power up"},
            "thresholds": {"low": 30, "high": 95, "gmin": 20}, "sensors": []}

    # Nobody watching: normal 30 s reports
    assert client.post("/api/device/report", headers=hdr, json=body).json()["interval_s"] == 30
    # The owner opens the live dashboard: the controller is asked to report every 5 s
    live = client.get("/api/devices/MC-LIVE01/live", headers=owner).json()
    assert live["device"]["online"] and live["report_every_s"] == 5 and live["schedule_sync"]["state"] == "none"
    assert client.post("/api/device/report", headers=hdr, json=body).json()["interval_s"] == 5
    # Someone else's controller stays hidden
    assert client.get("/api/devices/MC-E5965C/live", headers=owner).status_code == 404

    # A newer ON/OFF press replaces one still waiting
    first = client.post("/api/devices/MC-LIVE01/commands", headers=owner, json={"text": "MOTOR ON"}).json()
    client.post("/api/devices/MC-LIVE01/commands", headers=owner, json={"text": "MOTOR OFF"})
    cmds = client.get("/api/devices/MC-LIVE01/live", headers=owner).json()["commands"]
    assert cmds[0]["text"] == "MOTOR OFF" and cmds[0]["status"] == "pending"
    assert next(c for c in cmds if c["id"] == first["id"])["status"] == "failed"

    # Schedule sync: waiting until the controller acknowledges the batch, then synced
    client.post("/api/devices/MC-LIVE01/schedules", headers=owner, json={"on_time": "06:00", "off_time": "06:30"})
    assert client.get("/api/devices/MC-LIVE01/live", headers=owner).json()["schedule_sync"]["state"] == "waiting"
    sent = client.post("/api/device/report", headers=hdr, json=body).json()["commands"]
    body["acks"] = [{"id": c["id"], "ok": True, "result": "OK"} for c in sent]
    client.post("/api/device/report", headers=hdr, json=body)
    assert client.get("/api/devices/MC-LIVE01/live", headers=owner).json()["schedule_sync"]["state"] == "synced"


def test_passwords(client):
    tech = login(client, "tech@test.com", "tech123")
    r = client.post("/api/users", headers=tech, json={"email": "pw@test.com", "password": "first123", "role": "owner"})
    oid = r.json()["id"]
    owner = login(client, "pw@test.com", "first123")

    # Change password: needs the current one
    bad = client.post("/api/auth/change-password", headers=owner, json={"current_password": "nope", "new_password": "second123"})
    assert bad.status_code == 400
    assert client.post("/api/auth/change-password", headers=owner,
                       json={"current_password": "first123", "new_password": "second123"}).status_code == 204
    assert client.post("/api/auth/login", json={"email": "pw@test.com", "password": "first123"}).status_code == 401
    login(client, "pw@test.com", "second123")

    # Forgot password without email set up: the owner's technician gets one request (not a duplicate)
    assert client.get("/api/auth/reset-options").json()["method"] == "technician"
    assert client.post("/api/auth/forgot", json={"email": "pw@test.com"}).json()["method"] == "technician"
    client.post("/api/auth/forgot", json={"email": "PW@test.com"})
    assert client.post("/api/auth/forgot", json={"email": "nobody@test.com"}).json()["method"] == "technician"
    reqs = [i for i in client.get("/api/issues", headers=tech).json() if i["owner_id"] == oid and i["title"] == "Password reset requested"]
    assert len(reqs) == 1
    # A wrong code is refused
    assert client.post("/api/auth/reset", json={"email": "pw@test.com", "code": "123456", "new_password": "third123"}).status_code == 400


def test_reset_code_by_email(client, monkeypatch):
    from app import config
    from app.routers import auth as auth_router
    sent = {}
    monkeypatch.setattr(config, "SMTP_HOST", "smtp.test")
    monkeypatch.setattr(config, "SMTP_FROM", "noreply@test")
    monkeypatch.setattr(auth_router, "_send_code", lambda to, name, code: sent.update(to=to, code=code))
    assert client.post("/api/auth/forgot", json={"email": "pw@test.com"}).json()["method"] == "email"
    assert sent["to"] == "pw@test.com" and len(sent["code"]) == 6
    wrong = "000000" if sent["code"] != "000000" else "111111"
    assert client.post("/api/auth/reset", json={"email": "pw@test.com", "code": wrong, "new_password": "fourth123"}).status_code == 400
    assert client.post("/api/auth/reset", json={"email": "pw@test.com", "code": sent["code"], "new_password": "fourth123"}).status_code == 204
    login(client, "pw@test.com", "fourth123")
    # A used code can't be used again
    assert client.post("/api/auth/reset", json={"email": "pw@test.com", "code": sent["code"], "new_password": "fifth123"}).status_code == 400


def test_mqtt_link(client, monkeypatch):
    """Reports and commands over MQTT, with the broker replaced by a list."""
    import json

    from app import config, mqtt_bridge

    sent = []
    monkeypatch.setattr(config, "MQTT_HOST", "broker.test")
    monkeypatch.setattr(mqtt_bridge, "_connected", True)
    monkeypatch.setattr(mqtt_bridge, "_publish", lambda topic, payload: sent.append((topic, payload)))

    tech = login(client, "tech@test.com", "tech123")
    r = client.post("/api/users", headers=tech, json={"email": "mqtt@test.com", "password": "mqtt123", "role": "owner"})
    owner = login(client, "mqtt@test.com", "mqtt123")
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-MQTT01", "owner_id": r.json()["id"]}).json()["device_key"]
    body = {"fw": "0.3.0", "motor": {"on": False, "mode": "AUTO"}, "thresholds": {"low": 30, "high": 95, "gmin": 20},
            "sensors": [{"id": "SN-MQTT01", "type": "O", "seq": 1, "level": 61.5}]}

    def report(**extra):
        mqtt_bridge.handle_report("wlc/MC-MQTT01/telemetry", json.dumps({**body, **extra}).encode())
        return sent[-1]

    # Wrong key: refused, and the controller stays offline
    assert report(key="wrong-key-123") == ("wlc/MC-MQTT01/cmd", {"error": "key"})
    assert not client.get("/api/devices/MC-MQTT01/live", headers=owner).json()["device"]["online"]
    # A command queued before the first good report waits for it
    first = client.post("/api/devices/MC-MQTT01/commands", headers=owner, json={"text": "MOTOR ON"}).json()
    assert first["status"] == "pending" and len(sent) == 1

    # Good report: stored, online, and the waiting command comes back in the reply
    topic, reply = report(key=key)
    assert topic == "wlc/MC-MQTT01/cmd" and reply["interval_s"] in (5, 30)
    assert reply["commands"] == [{"id": first["id"], "cmd": "MOTOR ON"}]
    live = client.get("/api/devices/MC-MQTT01/live", headers=owner).json()
    assert live["device"]["online"] and live["device"]["status"]["sensors"][0]["level"] == 61.5

    # Now the controller is known to be on MQTT: the next command is pushed at once, without a report
    second = client.post("/api/devices/MC-MQTT01/commands", headers=owner, json={"text": "MOTOR OFF"}).json()
    assert sent[-1] == ("wlc/MC-MQTT01/cmd", {"commands": [{"id": second["id"], "cmd": "MOTOR OFF"}]})
    assert second["status"] == "sent"

    # The results come back in the next report
    report(key=key, acks=[{"id": first["id"], "ok": True, "result": "OK motor ON"}, {"id": second["id"], "ok": True, "result": "OK motor OFF"}])
    cmds = {c["id"]: c["status"] for c in client.get("/api/devices/MC-MQTT01/commands", headers=tech).json()}
    assert cmds[first["id"]] == "done" and cmds[second["id"]] == "done"

    # A broker that gives each device its own topics: the controller ID comes from the report itself
    mqtt_bridge.handle_report("devices/dev_abc123/telemetry", json.dumps({**body, "id": "MC-MQTT01", "key": key}).encode())
    assert sent[-1][0] == "devices/dev_abc123/cmd" and "interval_s" in sent[-1][1]
    third = client.post("/api/devices/MC-MQTT01/commands", headers=owner, json={"text": "MODE AUTO"}).json()
    assert sent[-1] == ("devices/dev_abc123/cmd", {"commands": [{"id": third["id"], "cmd": "MODE AUTO"}]})

    # Rubbish on the topic is ignored
    n = len(sent)
    mqtt_bridge.handle_report("wlc/MC-MQTT01/telemetry", b"not json")
    assert len(sent) == n


def test_aiota_link(client, monkeypatch):
    """AIOTA IoT Cloud: reports arrive as WebSocket events, replies and commands leave as AIOTA commands."""
    import json

    from app import aiota_link, config, mqtt_bridge

    posted = []

    class FakeResponse:
        status_code = 200
        text = ""

    def fake_post(url, json=None, **_kw):
        posted.append((url, json))
        return FakeResponse()

    monkeypatch.setattr(config, "AIOTA_EMAIL", "me@test.com")
    monkeypatch.setattr(mqtt_bridge, "_connected", True)
    monkeypatch.setattr(aiota_link, "_token", "tok")
    monkeypatch.setattr(aiota_link, "_on_report", mqtt_bridge.handle_report)
    monkeypatch.setattr(aiota_link.httpx, "post", fake_post)

    tech = login(client, "tech@test.com", "tech123")
    r = client.post("/api/users", headers=tech, json={"email": "aiota@test.com", "password": "aiota123", "role": "owner"})
    owner = login(client, "aiota@test.com", "aiota123")
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-AIOTA1", "owner_id": r.json()["id"]}).json()["device_key"]
    data = {"id": "MC-AIOTA1", "key": key, "overhead_pct": 48.0, "motor_on": 0, "fw": "0.3.0",
            "motor": {"on": False, "mode": "AUTO"}, "thresholds": {"low": 30, "high": 95},
            "sensors": [{"id": "SN-AIOTA1", "type": "O", "seq": 1, "level": 48.0}]}
    url = "https://mqtt.aiota.tech/api/devices/dev_abc123def456/commands"

    def event(d):
        aiota_link._handle_event(json.dumps({"type": "telemetry", "device": "dev_abc123def456", "time": "2026-11-12T10:00:00Z", "data": d}))

    # Someone else's device in the same AIOTA account, and status events, are ignored
    event({"temperature": 24.6})
    aiota_link._handle_event(json.dumps({"type": "status", "device": "dev_abc123def456", "online": True}))
    assert posted == []

    # A controller report: stored, and answered with a wlc_reply command through the API
    event(data)
    assert posted[-1][0] == url and posted[-1][1]["command"] == "wlc_reply"
    assert posted[-1][1]["params"]["commands"] == [] and posted[-1][1]["params"]["interval_s"] in (5, 30)
    live = client.get("/api/devices/MC-AIOTA1/live", headers=owner).json()
    assert live["device"]["online"] and live["device"]["status"]["sensors"][0]["level"] == 48.0

    # A button press goes out at once as a wlc_cmd command
    cmd = client.post("/api/devices/MC-AIOTA1/commands", headers=owner, json={"text": "MOTOR ON"}).json()
    assert posted[-1] == (url, {"command": "wlc_cmd", "params": {"commands": [{"id": cmd["id"], "cmd": "MOTOR ON"}]}})

    # Wrong key
    event({**data, "key": "wrong-key-123"})
    assert posted[-1] == (url, {"command": "wlc_badkey", "params": {"error": "key"}})


def test_ota_update(client, monkeypatch):
    """Firmware update over Wi-Fi: build, one-time download link, OTA command, finished by the next report."""
    import hashlib
    from pathlib import Path
    import tempfile

    from app.routers import firmware

    dev = login(client, "dev@test.com", "devpass123")
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "ota@test.com", "password": "ota123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-OTA001", "owner_id": oid}).json()["device_key"]
    hdr = {"X-Device-Id": "MC-OTA001", "X-Device-Key": key}
    body = {"fw": "0.3.1", "uptime": 500, "motor": {"on": False, "mode": "AUTO"}, "thresholds": {}, "sensors": []}
    image = b"\xe9" + b"firmware" * 1000

    def fake_compile(build_id, _user, db):  # no Arduino CLI in tests
        b = firmware._get_build(db, build_id)
        p = Path(tempfile.mkdtemp()) / "motor_controller.ino.bin"
        p.write_bytes(image)
        b.bin_path, b.status = str(p), "compiled"
        db.commit()
        return {}
    monkeypatch.setattr(firmware, "compile_build", fake_compile)

    # Old firmware: refused, it has to be flashed by USB once
    client.post("/api/device/report", headers=hdr, json=body)
    r = client.post("/api/firmware/ota/MC-OTA001", headers=dev)
    assert r.status_code == 409 and "0.3.2" in r.json()["detail"]
    # Motor running: refused
    client.post("/api/device/report", headers=hdr, json={**body, "fw": "0.3.2", "motor": {"on": True}})
    assert client.post("/api/firmware/ota/MC-OTA001", headers=dev).status_code == 409
    # Sensor nodes have no Wi-Fi; technicians can't start an update
    assert client.post("/api/firmware/ota/SN-E584F4", headers=dev).status_code == 400
    assert client.post("/api/firmware/ota/MC-OTA001", headers=tech).status_code == 403

    # Motor off, firmware 0.3.2: build + command with a download link and the MD5
    client.post("/api/device/report", headers=hdr, json={**body, "fw": "0.3.2"})
    r = client.post("/api/firmware/ota/MC-OTA001", headers=dev)
    assert r.status_code == 200, r.text
    version = r.json()["version"]
    sent = client.post("/api/device/report", headers=hdr, json={**body, "fw": "0.3.2"}).json()["commands"]
    assert len(sent) == 1 and sent[0]["cmd"].startswith("OTA http://")
    _, url, md5 = sent[0]["cmd"].split()
    assert md5 == hashlib.md5(image).hexdigest()
    # A second update while this one is on its way: refused
    assert client.post("/api/firmware/ota/MC-OTA001", headers=dev).status_code == 409
    # The controller downloads the file (no login, the token is the permission)
    dl = client.get(url[url.index("/api/"):])
    assert dl.status_code == 200 and dl.content == image and dl.headers["x-md5"] == md5
    assert client.get("/api/device/firmware/not-a-token").status_code == 404

    # It restarts and reports the new version (0.3.3+ also: the newest command it took): the update is done
    client.post("/api/device/report", headers=hdr, json={**body, "fw": version, "uptime": 0, "last_cmd": sent[0]["id"]})
    devs = {d["device_id"]: d for d in client.get("/api/firmware/devices", headers=dev).json()}
    assert devs["MC-OTA001"]["ota"]["status"] == "uploaded" and devs["MC-OTA001"]["fw_version"] == version
    cmds = client.get("/api/devices/MC-OTA001/commands", headers=tech).json()
    done = next(c for c in cmds if c["id"] == sent[0]["id"])
    assert done["status"] == "done" and done["result"].startswith("OK update installed")

    # A refused update (the controller answers ERR) shows as failed
    r = client.post("/api/firmware/ota/MC-OTA001", headers=dev)
    assert r.status_code == 200, r.text
    sent = client.post("/api/device/report", headers=hdr, json={**body, "fw": version}).json()["commands"]
    client.post("/api/device/report", headers=hdr, json={**body, "fw": version, "acks": [
        {"id": sent[0]["id"], "ok": False, "result": "ERR update failed: HTTP error: connection refused"}]})
    devs = {d["device_id"]: d for d in client.get("/api/firmware/devices", headers=dev).json()}
    assert devs["MC-OTA001"]["ota"]["status"] == "upload_failed" and "connection refused" in devs["MC-OTA001"]["ota"]["message"]


def test_lost_commands_are_sent_again(client, monkeypatch):
    """Firmware 0.3.3 reports the newest command it took: the web app re-sends what never arrived
    (pushed while the controller was reconnecting) and settles what ran but whose reply was lost."""
    from datetime import timedelta

    from app.db import SessionLocal
    from app.models import Command

    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "lost@test.com", "password": "lost123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-LOST01", "owner_id": oid}).json()["device_key"]
    hdr = {"X-Device-Id": "MC-LOST01", "X-Device-Key": key}
    body = {"fw": "0.3.3", "motor": {"on": False}, "thresholds": {}, "sensors": [], "last_cmd": 0}
    client.post("/api/device/report", headers=hdr, json=body)

    ssid = client.post("/api/devices/MC-LOST01/commands", headers=tech, json={"text": "SET SSID Home"}).json()
    pw = client.post("/api/devices/MC-LOST01/commands", headers=tech, json={"text": "SET PASS secret123"}).json()
    sent = client.post("/api/device/report", headers=hdr, json=body)["commands"] if False else \
        client.post("/api/device/report", headers=hdr, json=body).json()["commands"]
    assert [c["id"] for c in sent] == [ssid["id"], pw["id"]]

    def age(cmd_id, seconds):  # pretend it was sent a while ago
        with SessionLocal() as db:
            c = db.get(Command, cmd_id)
            c.sent_at = c.sent_at - timedelta(seconds=seconds)
            c.created_at = c.created_at - timedelta(seconds=seconds)
            db.commit()

    # The controller took SSID (and replied) but never got PASS
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": ssid["id"],
                                                        "acks": [{"id": ssid["id"], "ok": True, "result": "OK SSID = Home"}]})
    # Not yet: give a pushed command time to arrive
    assert client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": ssid["id"]}).json()["commands"] == []
    age(pw["id"], 30)
    again = client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": ssid["id"]}).json()["commands"]
    assert [c["id"] for c in again] == [pw["id"]]

    # It ran PASS, then restarted before replying: settled as done from last_cmd
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": pw["id"]})
    cmds = {c["id"]: c for c in client.get("/api/devices/MC-LOST01/commands", headers=tech).json()}
    assert cmds[ssid["id"]]["status"] == "done" and cmds[pw["id"]]["status"] == "done"
    assert "lost" in cmds[pw["id"]]["result"]

    # A command that never gets through is given up after a while
    gone = client.post("/api/devices/MC-LOST01/commands", headers=tech, json={"text": "SET LOW 35"}).json()
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": pw["id"]})
    age(gone["id"], 16 * 60)
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": pw["id"]})
    cmds = {c["id"]: c for c in client.get("/api/devices/MC-LOST01/commands", headers=tech).json()}
    assert cmds[gone["id"]]["status"] == "failed"

    # Older firmware (no last_cmd): nothing is re-sent
    old = client.post("/api/devices/MC-LOST01/commands", headers=tech, json={"text": "SET LOW 36"}).json()
    nolast = {k: v for k, v in body.items() if k != "last_cmd"}
    client.post("/api/device/report", headers=hdr, json=nolast)
    age(old["id"], 60)
    assert client.post("/api/device/report", headers=hdr, json=nolast).json()["commands"] == []


def test_controller_log_and_sensor_battery(client):
    """Firmware 0.3.6 sends its event log (also what happened offline) until the web app confirms it,
    and sensor 0.2.0 adds its battery and how well it hears the controller."""
    import time as _time
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "log@test.com", "password": "log123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-LOG001", "owner_id": oid}).json()["device_key"]
    owner = login(client, "log@test.com", "log123")
    hdr = {"X-Device-Id": "MC-LOG001", "X-Device-Key": key}
    t0 = int(_time.time()) - 3600
    events = [{"n": 7, "text": "Wi-Fi lost - motor control continues offline", "t": t0},
              {"n": 8, "text": "MOTOR ON (AUTO)", "t": t0 + 60},
              {"n": 9, "text": "controller started (power on, firmware 0.3.6)"},          # no clock, earlier boot
              {"n": 10, "text": "MOTOR OFF - overhead tank full (ran 12 min 0 s)", "ago_s": 30}]
    body = {"fw": "0.3.6", "uptime": 40, "motor": {"on": False}, "thresholds": {"norise": 10},
            "sensors": [{"id": "SN-LOG001", "type": "O", "seq": 3, "level": 80.0, "rssi": -88, "snr": 7.5,
                         "battery_mv": 3920, "down_rssi": -91}],
            "ota": {"phase": "", "trial": False, "confirmed": False, "slot": "app0"},
            "events": events, "last_cmd": 0}
    r = client.post("/api/device/report", headers=hdr, json=body).json()
    assert r["events_ok"] == 10
    # Sent again (the reply was lost): stored once
    assert client.post("/api/device/report", headers=hdr, json=body).json()["events_ok"] == 10
    log = client.get("/api/devices/MC-LOG001/log", headers=owner).json()
    assert [e["n"] for e in log].count(8) == 1 and len(log) == 4
    by_n = {e["n"]: e for e in log}
    assert by_n[7]["time_known"] and not by_n[9]["time_known"]
    assert by_n[8]["ts"].startswith(_time.strftime("%Y-%m-%d", _time.gmtime(t0 + 60)))
    # No events: no events_ok
    assert "events_ok" not in client.post("/api/device/report", headers=hdr, json={**body, "events": []}).json()
    # The sensor's battery and signal reach the dashboard
    live = client.get("/api/devices/MC-LOG001", headers=owner).json()
    s = live["status"]["sensors"][0]
    assert s["battery_mv"] == 3920 and s["down_rssi"] == -91 and s["snr"] == 7.5
    assert live["status"]["ota"]["slot"] == "app0"
    # Staff may set the dry-run stop time; owners may not
    assert client.post("/api/devices/MC-LOG001/commands", headers=tech, json={"text": "SET NORISE 15"}).status_code == 201
    assert client.post("/api/devices/MC-LOG001/commands", headers=owner, json={"text": "SET NORISE 0"}).status_code == 403


def _ota_setup(client, monkeypatch, device_id, email, fw="0.3.6"):
    import tempfile
    from pathlib import Path
    from app.routers import firmware
    dev = login(client, "dev@test.com", "devpass123")
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": email, "password": "ota123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": device_id, "owner_id": oid}).json()["device_key"]
    hdr = {"X-Device-Id": device_id, "X-Device-Key": key}
    body = {"fw": fw, "uptime": 500, "motor": {"on": False}, "thresholds": {}, "sensors": [], "last_cmd": 0,
            "ota": {"phase": "", "trial": False, "confirmed": False, "slot": "app0"}}

    def fake_compile(build_id, _user, db):
        b = firmware._get_build(db, build_id)
        p = Path(tempfile.mkdtemp()) / "motor_controller.ino.bin"
        p.write_bytes(b"\xe9" + b"fw" * 100)
        b.bin_path, b.status = str(p), "compiled"
        db.commit()
        return {}
    monkeypatch.setattr(firmware, "compile_build", fake_compile)
    client.post("/api/device/report", headers=hdr, json=body)
    return dev, hdr, body


def _ota_row(client, dev, device_id):
    return {d["device_id"]: d for d in client.get("/api/firmware/devices", headers=dev).json()}[device_id]["ota"]


def test_ota_steps_and_rollback(client, monkeypatch):
    """The Devices page follows an update step by step, and spots a controller that went back to its old version."""
    from app import config
    from app.db import SessionLocal
    from app.models import FirmwareBuild
    dev, hdr, body = _ota_setup(client, monkeypatch, "MC-STEP01", "step@test.com")
    r = client.post("/api/firmware/ota/MC-STEP01", headers=dev)
    assert r.status_code == 200, r.text
    new, cmd_id = r.json()["version"], r.json()["command_id"]
    assert _ota_row(client, dev, "MC-STEP01")["step"] == "sent"
    sent = client.post("/api/device/report", headers=hdr, json=body).json()["commands"]
    assert sent[0]["id"] == cmd_id
    # It took the command, then says it is downloading
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": cmd_id})
    assert _ota_row(client, dev, "MC-STEP01")["step"] == "received"
    client.post("/api/device/report", headers=hdr, json={**body, "last_cmd": cmd_id, "ota": {**body["ota"], "phase": "downloading"}})
    assert _ota_row(client, dev, "MC-STEP01")["step"] == "downloading"
    # Restarted with the new version, on trial; then confirmed
    trial = {**body, "fw": new, "uptime": 0, "last_cmd": cmd_id, "ota": {"phase": "", "trial": True, "confirmed": False, "slot": "app1"}}
    client.post("/api/device/report", headers=hdr, json=trial)
    assert _ota_row(client, dev, "MC-STEP01")["step"] == "installed"
    client.post("/api/device/report", headers=hdr, json={**trial, "uptime": 30, "ota": {**trial["ota"], "trial": False, "confirmed": True}})
    row = _ota_row(client, dev, "MC-STEP01")
    assert row["step"] == "confirmed" and row["status"] == "uploaded"
    # The command is settled by the update itself, not as "reply lost" when the controller took it
    tech = login(client, "tech@test.com", "tech123")
    ota_cmd = next(c for c in client.get("/api/devices/MC-STEP01/commands", headers=tech).json() if c["id"] == cmd_id)
    assert ota_cmd["status"] == "done" and ota_cmd["result"].startswith("OK update installed")

    # Next update: installed (on trial), then the old version comes back by itself (rollback)
    r = client.post("/api/firmware/ota/MC-STEP01", headers=dev)
    assert r.status_code == 200, r.text
    cmd_id = r.json()["command_id"]
    with SessionLocal() as db:   # pretend this build came from 0.3.5
        b = db.query(FirmwareBuild).filter_by(device_id="MC-STEP01").order_by(FirmwareBuild.id.desc()).first()
        b.ota_from = "0.3.5"
        db.commit()
    client.post("/api/device/report", headers=hdr, json={**trial, "uptime": 600})
    client.post("/api/device/report", headers=hdr, json={**trial, "uptime": 0, "last_cmd": cmd_id})
    assert _ota_row(client, dev, "MC-STEP01")["step"] == "installed"
    client.post("/api/device/report", headers=hdr, json={**body, "fw": "0.3.5", "uptime": 5, "last_cmd": cmd_id})
    row = _ota_row(client, dev, "MC-STEP01")
    assert row["step"] == "rolled_back" and "went back to v0.3.5" in row["message"]

    # A hosted web app sends https links; older firmware can't follow them
    monkeypatch.setattr(config, "PUBLIC_URL", "https://water.example.com")
    r = client.post("/api/firmware/ota/MC-STEP01", headers=dev)
    assert r.status_code == 409 and "0.3.6" in r.json()["detail"]
    client.post("/api/device/report", headers=hdr, json=body)
    r = client.post("/api/firmware/ota/MC-STEP01", headers=dev)
    assert r.status_code == 200, r.text
    sent = client.post("/api/device/report", headers=hdr, json=body).json()["commands"]
    assert sent[0]["cmd"].startswith("OTA https://water.example.com/api/device/firmware/")


def test_ota_bulk(client, monkeypatch):
    """Several controllers at once: the ones that can be updated are built and sent in the background."""
    import time as _time
    dev, hdr1, body = _ota_setup(client, monkeypatch, "MC-BULK01", "bulk1@test.com")
    _, hdr2, _ = _ota_setup(client, monkeypatch, "MC-BULK02", "bulk2@test.com")
    client.post("/api/device/report", headers=hdr2, json={**body, "motor": {"on": True}})   # busy: refused
    r = client.post("/api/firmware/ota-bulk", headers=dev, json={"device_ids": ["MC-BULK01", "mc-bulk02", "SN-NOPE01", "MC-BULK01"]})
    assert r.status_code == 200, r.text
    res = {x["device_id"]: x for x in r.json()["results"]}
    assert r.json()["queued"] == 1 and res["MC-BULK01"]["ok"]
    assert not res["MC-BULK02"]["ok"] and "motor is running" in res["MC-BULK02"]["message"]
    assert not res["SN-NOPE01"]["ok"]
    for _ in range(50):   # the background worker builds and sends it
        if _ota_row(client, dev, "MC-BULK01")["step"] == "sent":
            break
        _time.sleep(0.1)
    assert _ota_row(client, dev, "MC-BULK01")["step"] == "sent"
    sent = client.post("/api/device/report", headers=hdr1, json=body).json()["commands"]
    assert len(sent) == 1 and sent[0]["cmd"].startswith("OTA http://")
    # Only the developer
    tech = login(client, "tech@test.com", "tech123")
    assert client.post("/api/firmware/ota-bulk", headers=tech, json={"device_ids": ["MC-BULK01"]}).status_code == 403


def test_rollback_test(client, monkeypatch):
    """Developer rollback test: the web app stops answering the new firmware on trial, so it can't confirm and
    goes back to the old app slot by itself (same version re-installed: the slot tells them apart)."""
    from app.routers import device_api
    dev, hdr, body = _ota_setup(client, monkeypatch, "MC-RBT001", "rbt@test.com")
    old = {**body, "ota": {"phase": "", "trial": False, "confirmed": True, "slot": "app1"}}
    client.post("/api/device/report", headers=hdr, json=old)
    r = client.post("/api/firmware/ota/MC-RBT001?test_rollback=true", headers=dev)
    assert r.status_code == 200, r.text
    new, cmd_id = r.json()["version"], r.json()["command_id"]
    client.post("/api/device/report", headers=hdr, json=old)
    # Restarted on the other slot, on trial: from now on its reports get no answer
    trial = {**body, "fw": new, "uptime": 0, "last_cmd": cmd_id, "ota": {"phase": "", "trial": True, "confirmed": False, "slot": "app0"}}
    assert client.post("/api/device/report", headers=hdr, json=trial).status_code == 503
    assert device_api.replies_held("MC-RBT001")
    assert _ota_row(client, dev, "MC-RBT001")["step"] == "installed"
    assert client.post("/api/device/report", headers=hdr, json={**trial, "uptime": 40}).status_code == 503
    # 10 min later it gives up and boots the old slot again: test passed, answers resume
    r = client.post("/api/device/report", headers=hdr, json={**old, "fw": new, "uptime": 2, "last_cmd": cmd_id})
    assert r.status_code == 200
    row = _ota_row(client, dev, "MC-RBT001")
    assert row["step"] == "rolled_back" and row["message"].startswith("Rollback test passed") and "app1" in row["message"]
    assert not device_api.replies_held("MC-RBT001")


def test_alerts(client, monkeypatch):
    """Alerts go out automatically by SMS and email to the phone and email in the owner's account:
    raised once when something goes wrong, cleared when it's over."""
    from datetime import timedelta

    from app import alerts, config
    from app.db import SessionLocal
    from app.models import Device

    monkeypatch.setattr(alerts, "SYNC_FOR_TESTS", True)
    monkeypatch.setattr(config, "ALERT_CHANNELS", ["email", "sms"])
    monkeypatch.setattr(alerts, "SETTLE", timedelta(0))   # the minute's wait has its own test
    monkeypatch.setattr(config, "SMS_PROVIDER", "fast2sms")
    monkeypatch.setattr(config, "FAST2SMS_KEY", "k")
    sent = []
    monkeypatch.setattr(alerts, "email_ready", lambda: True)
    monkeypatch.setattr(alerts, "_send_email", lambda to, subject, body: sent.append(("email", to, subject, body)) or "sent")

    class _R:
        status_code = 200

        def __init__(self, ok=True):
            self.ok = ok

        def json(self):
            return {"return": self.ok, "message": ["SMS sent"] if self.ok else "Invalid key"}
    sms = []
    monkeypatch.setattr(alerts.httpx, "post", lambda url, headers, json, timeout: sms.append((url, json)) or _R())

    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "alert@test.com", "password": "alert123", "role": "owner",
                                                         "name": "Ravi", "phone": "98765 43210"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-ALRT01", "owner_id": oid}).json()["device_key"]
    owner = login(client, "alert@test.com", "alert123")
    hdr = {"X-Device-Id": "MC-ALRT01", "X-Device-Key": key}
    oh = {"id": "SN-ALRT01", "type": "O", "seq": 1, "level": 60.0, "online": True}
    gr = {"id": "SN-ALRT02", "type": "G", "seq": 1, "level": 70.0, "online": True}
    body = {"fw": "0.3.6", "uptime": 100, "motor": {"on": False, "fault": ""}, "thresholds": {"low": 30, "high": 95, "gmin": 20},
            "sensors": [oh, gr]}

    def report(**kw):
        assert client.post("/api/device/report", headers=hdr, json={**body, **kw}).status_code == 200
        alerts.flush_sync()

    def active():
        return {(a["kind"], a["subject"]) for a in client.get("/api/alerts?active=true", headers=owner).json()}

    report()
    assert active() == set() and not sent and not sms

    # The dry-run stop: one alert, by email and SMS to the owner's own address and phone - not again next report
    fault = "water not rising for 10 min - pump dry, no water at the source, or pipe blocked"
    report(motor={"on": False, "fault": fault})
    assert active() == {("no_rise", "")}
    assert sent[0][1] == "alert@test.com" and "Water not rising" in sent[0][2] and "Ravi" in sent[0][3]
    assert sms[0][1]["numbers"] == "9876543210" and sms[0][1]["route"] == "q" and "Water not rising" in sms[0][1]["message"]
    report(motor={"on": False, "fault": fault})
    assert len(sent) == 1 and len(sms) == 1
    a = client.get("/api/alerts?active=true", headers=owner).json()[0]
    assert a["sent"] == {"email": "sent", "sms": "sent"}
    report()   # fault reset: cleared
    assert active() == set()

    # Low battery with hysteresis, ground low, overhead almost empty, overflow, sensor offline
    report(sensors=[{**oh, "battery_mv": 3400}, gr])
    assert ("battery_low", "SN-ALRT01") in active()
    report(sensors=[{**oh, "battery_mv": 3550}, gr])          # a little better: still low
    assert ("battery_low", "SN-ALRT01") in active()
    report(sensors=[{**oh, "battery_mv": 3700, "level": 8.0}, {**gr, "level": 18.0}])
    assert active() == {("overhead_low", "SN-ALRT01"), ("ground_low", "SN-ALRT02")}
    report(sensors=[{**oh, "level": 99.0, "flags": 2}, {**gr, "online": False}])
    assert active() == {("overflow", "SN-ALRT01"), ("sensor_offline", "SN-ALRT02")}
    report()

    # Flapping: the same alert again within 30 min is recorded but not sent again
    n = len(sms)
    report(motor={"on": False, "fault": fault})
    assert len(sms) == n and "not sent again" in client.get("/api/alerts?active=true", headers=owner).json()[0]["sent"]["note"]
    report()

    # Offline: the checker raises it once; the next report clears it and says so
    with SessionLocal() as db:
        d = db.query(Device).filter_by(device_id="MC-ALRT01").one()
        d.last_seen = d.last_seen - timedelta(minutes=25)
        db.commit()
        n = len(sms)
        assert alerts.check_offline(db) == 1 and alerts.check_offline(db) == 0
    alerts.flush_sync()
    assert ("controller_offline", "") in active() and len(sms) == n + 1 and "offline" in sms[-1][1]["message"]
    report()
    assert active() == set() and "over" in sms[-1][1]["message"]

    # Not set up / no phone: recorded, nothing breaks
    monkeypatch.setattr(config, "FAST2SMS_KEY", "")
    assert alerts.deliver("x@test.com", "", "T", "B")["sms"].startswith("not set up")
    monkeypatch.setattr(config, "FAST2SMS_KEY", "k")
    assert alerts.deliver("x@test.com", "", "T", "B")["sms"].startswith("no phone number")
    monkeypatch.setattr(config, "SMS_PROVIDER", "twilio")
    assert alerts.deliver("x@test.com", "9876543210", "T", "B")["sms"].startswith("not set up")

    # Other owners don't see these alerts; only the developer can send a test
    client.post("/api/users", headers=tech, json={"email": "alert2@test.com", "password": "alert123", "role": "owner"})
    assert client.get("/api/alerts", headers=login(client, "alert2@test.com", "alert123")).json() == []
    assert client.post("/api/alerts/test", headers=owner, json={"email": "a@b.co"}).status_code == 403
    dev = login(client, "dev@test.com", "devpass123")
    st = client.get("/api/alerts/status", headers=dev).json()
    assert set(st["channels"]) == {"email", "sms"}
    res = client.post("/api/alerts/test", headers=dev, json={"email": "me@test.com", "phone": ""}).json()["results"]
    assert res["email"] == "sent" and res["sms"].startswith("not set up")


def test_commands_renumbered_after_new_database(client):
    """A controller that took command #40 from an earlier database skips IDs up to 40 as "already done".
    The server notices and numbers its commands after 40."""
    tech = login(client, "tech@test.com", "tech123")
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-RENUM1"}).json()["device_key"]
    hdr = {"X-Device-Id": "MC-RENUM1", "X-Device-Key": key}
    body = {"fw": "0.3.6", "uptime": 100, "motor": {"on": False, "fault": ""}, "thresholds": {}, "sensors": []}

    def report(**kw):
        r = client.post("/api/device/report", headers=hdr, json={**body, **kw})
        assert r.status_code == 200
        return r.json()

    # The command was already handed out under the old numbers and skipped: it goes again, numbered after 40
    cid = client.post("/api/devices/MC-RENUM1/commands", headers=tech, json={"text": "MOTOR ON"}).json()["id"]
    sent = report(last_cmd=40)["commands"]
    assert sent == [{"id": cid + 40, "cmd": "MOTOR ON"}]
    reply = report(last_cmd=cid + 40, acks=[{"id": cid + 40, "ok": True, "result": "OK motor on"}])
    assert reply["commands"] == []
    cmd = next(c for c in client.get("/api/devices/MC-RENUM1/commands", headers=tech).json() if c["id"] == cid)
    assert cmd["status"] == "done" and cmd["result"] == "OK motor on"

    # A command skipped as "already done" in the same report that reveals the old numbers is sent again
    cid2 = client.post("/api/devices/MC-RENUM1/commands", headers=tech, json={"text": "MOTOR OFF"}).json()["id"]
    from app.db import SessionLocal
    from app.models import Device
    with SessionLocal() as db:
        db.query(Device).filter_by(device_id="MC-RENUM1").one().cmd_base = 0   # as if the database were new again
        db.commit()
    assert report()["commands"] == [{"id": cid2, "cmd": "MOTOR OFF"}]
    again = report(last_cmd=500, acks=[{"id": cid2, "ok": True, "result": "OK already done"}])["commands"]
    assert again == [{"id": cid2 + 500, "cmd": "MOTOR OFF"}]


def test_level_alerts_wait_a_minute(client, monkeypatch):
    """A tank level hovering or jumping (sensor being moved) doesn't raise and clear an alert every few seconds:
    level alerts start and end only after a minute. Faults are still immediate."""
    from datetime import datetime, timedelta, timezone

    from app import alerts

    monkeypatch.setattr(alerts, "SYNC_FOR_TESTS", True)
    clock = [datetime(2026, 1, 1, tzinfo=timezone.utc)]
    monkeypatch.setattr(alerts, "utcnow", lambda: clock[0])
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "settle@test.com", "password": "settle123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-SETL01", "owner_id": oid}).json()["device_key"]
    owner = login(client, "settle@test.com", "settle123")
    hdr = {"X-Device-Id": "MC-SETL01", "X-Device-Key": key}

    def report(level, fault="", after=0):
        clock[0] += timedelta(seconds=after)
        body = {"fw": "0.3.6", "uptime": 100, "motor": {"on": False, "fault": fault}, "thresholds": {"low": 30, "high": 95},
                "sensors": [{"id": "SN-SETL01", "type": "O", "seq": 1, "level": level, "online": True}]}
        assert client.post("/api/device/report", headers=hdr, json=body).status_code == 200
        return {a["kind"] for a in client.get("/api/alerts?active=true", headers=owner).json()}

    assert report(5) == set()                       # just went low: wait
    assert report(80, after=20) == set()            # jumped back: forgotten
    assert report(5, after=20) == set()
    assert report(5, after=30) == set()             # low for 30 s
    assert report(5, after=31) == {"overhead_low"}  # low for over a minute: raised
    assert report(80, after=10) == {"overhead_low"} # back up: stays until a minute has passed
    assert report(80, after=61) == set()
    assert report(80, fault="ran too long", after=1) == {"motor_fault"}   # faults: straight away


def test_other_tank_sensor(client):
    """A sensor can be an "other" tank (type X) with a name the technician typed; it is stored, reported and shown
    with its name, and the motor logic doesn't care."""
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "other@test.com", "password": "other123", "role": "owner"}).json()["id"]
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-OTHR01", "owner_id": oid}).json()["device_key"]
    r = client.post("/api/devices", headers=tech, json={"device_id": "SN-OTHR01", "owner_id": oid, "tank_type": "X", "motor_ctrl_id": "MC-OTHR01"})
    assert r.status_code == 201 and r.json()["tank_type"] == "X"
    assert client.patch("/api/devices/SN-OTHR01", headers=tech, json={"settings": {"label": "Borewell tank", "height_cm": 120}}).status_code == 200
    assert client.post("/api/devices", headers=tech, json={"device_id": "SN-OTHR02", "owner_id": oid, "tank_type": "Z"}).status_code == 422

    hdr = {"X-Device-Id": "MC-OTHR01", "X-Device-Key": key}
    body = {"fw": "0.3.7", "uptime": 10, "motor": {"on": False, "fault": ""}, "thresholds": {"low": 30, "high": 95},
            "sensors": [{"id": "SN-OTHR01", "type": "X", "seq": 1, "level": 4.0, "online": True}]}
    assert client.post("/api/device/report", headers=hdr, json=body).status_code == 200
    owner = login(client, "other@test.com", "other123")
    live = client.get("/api/devices/MC-OTHR01/live", headers=owner).json()
    tank = next(t for t in live["tanks"] if t["sensor_id"] == "SN-OTHR01")
    assert tank["tank_type"] == "X" and tank["label"] == "Borewell tank" and tank["height_cm"] == 120
    assert live["device"]["status"]["sensors"][0]["type"] == "X"
    # no "tank almost empty" alert for it: only overhead and ground tanks have limits
    assert client.get("/api/alerts?active=true", headers=owner).json() == []


def test_owner_wifi_change(client):
    """An owner can give the controller a second Wi-Fi from the app. Passwords are hidden in lists and wiped once
    the controller has them; older firmware says it needs an update; other owners can't touch it."""
    tech = login(client, "tech@test.com", "tech123")
    oid = client.post("/api/users", headers=tech, json={"email": "wifi@test.com", "password": "wifi1234", "role": "owner"}).json()["id"]
    client.post("/api/users", headers=tech, json={"email": "wifi2@test.com", "password": "wifi1234", "role": "owner"})
    key = client.post("/api/devices", headers=tech, json={"device_id": "MC-WIFI01", "owner_id": oid}).json()["device_key"]
    owner = login(client, "wifi@test.com", "wifi1234")
    other = login(client, "wifi2@test.com", "wifi1234")
    hdr = {"X-Device-Id": "MC-WIFI01", "X-Device-Key": key}
    body = {"uptime": 10, "motor": {"on": False, "fault": ""}, "thresholds": {}, "sensors": []}

    def report(**kw):
        r = client.post("/api/device/report", headers=hdr, json={**body, **kw})
        assert r.status_code == 200
        return r.json()

    # older firmware: told to update first
    report(fw="0.3.7")
    r = client.post("/api/devices/MC-WIFI01/wifi", headers=owner, json={"ssid": "NewNet", "password": "secret-pass"})
    assert r.status_code == 409 and "0.3.8" in r.json()["detail"]

    report(fw="0.3.8", wifi_ssid="OldNet", wifi_spare="")
    live = client.get("/api/devices/MC-WIFI01/live", headers=owner).json()["wifi"]
    assert live == {"connected_to": "OldNet", "spare": None, "supported": True, "change": None}

    # bad input and other owners
    assert client.post("/api/devices/MC-WIFI01/wifi", headers=owner, json={"ssid": "NewNet", "password": "short"}).status_code == 422
    assert client.post("/api/devices/MC-WIFI01/wifi", headers=owner, json={"ssid": " NewNet", "password": "secret-pass"}).status_code == 422
    assert client.post("/api/devices/MC-WIFI01/wifi", headers=other, json={"ssid": "NewNet", "password": "secret-pass"}).status_code == 404
    assert client.post("/api/devices/MC-WIFI01/commands", headers=owner, json={"text": "SET SSID NewNet"}).status_code == 403   # the main Wi-Fi stays staff-only

    # the change: name first, then password; the password is never shown
    assert client.post("/api/devices/MC-WIFI01/wifi", headers=owner, json={"ssid": "New Net", "password": "secret-pass"}).status_code == 201
    cmds = client.get("/api/devices/MC-WIFI01/commands", headers=owner).json()
    assert [c["text"] for c in cmds[::-1]] == ["SET SSID2 New Net", "SET PASS2 ********"]
    assert "secret-pass" not in str(cmds)
    assert client.get("/api/devices/MC-WIFI01/live", headers=owner).json()["wifi"]["change"]["state"] == "waiting"

    sent = report()["commands"]
    assert [c["cmd"] for c in sent] == ["SET SSID2 New Net", "SET PASS2 secret-pass"]
    acks = [{"id": c["id"], "ok": True, "result": "OK"} for c in sent]
    report(acks=acks, last_cmd=sent[-1]["id"])
    from app.db import SessionLocal
    from app.models import Command
    with SessionLocal() as db:   # wiped from the database once the controller has it
        assert "secret-pass" not in " ".join(c.text for c in db.query(Command).filter_by(controller_id="MC-WIFI01"))
    w = client.get("/api/devices/MC-WIFI01/live", headers=owner).json()["wifi"]
    assert w["change"]["state"] == "saved" and w["change"]["ssid"] == "New Net" and w["change"]["joined"] is False

    # the controller joined the new network and keeps the old one as the spare
    report(wifi_ssid="New Net", wifi_spare="OldNet")
    w = client.get("/api/devices/MC-WIFI01/live", headers=owner).json()["wifi"]
    assert w["connected_to"] == "New Net" and w["spare"] == "OldNet" and w["change"]["joined"] is True

    # forget the spare
    assert client.delete("/api/devices/MC-WIFI01/wifi", headers=owner).status_code == 200
    assert report()["commands"][0]["cmd"] == "SET SSID2 -"
    assert client.get("/api/devices/MC-WIFI01/live", headers=owner).json()["wifi"]["change"] is None


def _site(client, tech, suffix, **extra):
    """A technician's owner with one controller and one overhead sensor."""
    oid = client.post("/api/users", headers=tech, json={"email": f"{suffix}@test.com", "password": "site1234", "role": "owner",
                                                         "name": suffix.title(), "address": "Hubli (15.349955, 75.138290)"}).json()["id"]
    cid, sid = f"MC-{suffix.upper()}", f"SN-{suffix.upper()}"
    key = client.post("/api/devices", headers=tech, json={"device_id": cid, "owner_id": oid}).json()["device_key"]
    assert client.post("/api/devices", headers=tech, json={"device_id": sid, "owner_id": oid, "tank_type": "O", "motor_ctrl_id": cid}).status_code == 201
    return oid, cid, sid, key


def test_usage_electricity_and_site(client):
    """Litres filled = how far the overhead tank rose while the motor ran x its size; electricity = HP x hours x tariff."""
    from datetime import timedelta

    from app.db import SessionLocal
    from app.models import MotorEvent, Reading, utcnow

    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "usg1")
    owner = login(client, "usg1@test.com", "site1234")
    # only staff set up the site
    assert client.patch(f"/api/devices/{cid}/site", headers=owner, json={"motor_hp": 2}).status_code == 403
    assert client.patch(f"/api/devices/{cid}/site", headers=tech,
                        json={"motor_hp": 2, "tariff": 8, "capacities": {sid: 1000}}).status_code == 200
    assert client.patch(f"/api/devices/{cid}/site", headers=tech, json={"capacities": {"SN-NOPE": 5}}).status_code == 404

    now = utcnow()
    with SessionLocal() as db:
        for mins, on in ((70, True), (30, False)):                # the motor ran for 40 minutes
            db.add(MotorEvent(controller_id=cid, motor_on=on, mode="AUTO", reason="t", ts=now - timedelta(minutes=mins)))
        for mins, level in ((75, 30.0), (60, 45.0), (45, 58.0), (28, 70.0), (10, 69.0)):
            db.add(Reading(controller_id=cid, sensor_id=sid, tank_type="O", level=level, ts=now - timedelta(minutes=mins)))
        db.commit()
    u = client.get(f"/api/devices/{cid}/usage", headers=owner).json()
    w = u["periods"]["week"]
    assert w["minutes"] == 40.0 and w["starts"] == 1
    assert w["rise_pct"] == 40.0 and w["litres"] == 400          # 30% -> 70% of 1000 litres
    assert w["units"] == 0.99 and w["cost"] == 7.92              # 2 HP = 1.492 kW for 40 min, at 8 per unit
    assert u["capacity_l"] == 1000 and u["motor_hp"] == 2 and u["service"]["due"] is False

    # without the technician's numbers the app says what it knows, not a made-up figure
    oid2, cid2, sid2, _ = _site(client, tech, "usg2")
    p = client.get(f"/api/devices/{cid2}/usage", headers=login(client, "usg2@test.com", "site1234")).json()["periods"]["week"]
    assert p["litres"] is None and p["units"] is None and p["cost"] is None


def test_service_reminders(client, monkeypatch):
    from datetime import timedelta

    from app import alerts, insights
    from app.db import SessionLocal
    from app.models import Device, utcnow

    monkeypatch.setattr(alerts, "SYNC_FOR_TESTS", True)
    monkeypatch.setattr(alerts, "email_ready", lambda: False)
    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "svc1")
    owner = login(client, "svc1@test.com", "site1234")
    assert client.get("/api/service/due", headers=tech).json() == []
    with SessionLocal() as db:                                    # installed 7 months ago, serviced every 6
        d = db.query(Device).filter_by(device_id=cid).one()
        d.installed_at = utcnow() - timedelta(days=215)
        db.commit()
        assert insights.check_service(db) >= 1
    due = [x for x in client.get("/api/service/due", headers=tech).json() if x["controller_id"] == cid]
    assert due and "months" in due[0]["why"]
    assert any(a["kind"] == "service_due" for a in client.get("/api/alerts?active=true", headers=owner).json())
    assert client.post(f"/api/devices/{cid}/serviced", headers=owner).status_code == 403
    assert client.post(f"/api/devices/{cid}/serviced", headers=tech).status_code == 200
    with SessionLocal() as db:
        insights.check_service(db)
    assert not [x for x in client.get("/api/service/due", headers=tech).json() if x["controller_id"] == cid]
    assert not any(a["kind"] == "service_due" for a in client.get("/api/alerts?active=true", headers=owner).json())


def test_family_logins(client):
    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "fam1")
    owner = login(client, "fam1@test.com", "site1234")
    assert client.post("/api/family", headers=owner, json={"name": "Asha", "email": "asha@test.com", "password": "asha1234"}).status_code == 201
    assert client.post("/api/family", headers=owner, json={"name": "Dup", "email": "asha@test.com", "password": "asha1234"}).status_code == 409
    mid = client.post("/api/family", headers=owner, json={"name": "Ravi", "email": "ravi.f@test.com", "password": "ravi1234", "can_control": True}).json()["id"]
    assert [m["email"] for m in client.get("/api/family", headers=owner).json()] == ["asha@test.com", "ravi.f@test.com"]

    view = login(client, "asha@test.com", "asha1234")           # view only
    ctrl = login(client, "ravi.f@test.com", "ravi1234")
    assert client.get(f"/api/devices/{cid}/live", headers=view).status_code == 200      # sees the owner's controller
    for hdr, code in ((view, 403), (ctrl, 201)):
        assert client.post(f"/api/devices/{cid}/commands", headers=hdr, json={"text": "MOTOR ON"}).status_code == code
    assert client.post(f"/api/devices/{cid}/schedules", headers=view, json={"on_time": "06:00", "off_time": "06:30"}).status_code == 403
    assert client.post(f"/api/devices/{cid}/wifi", headers=view, json={"ssid": "X", "password": "password1"}).status_code in (403, 409)
    assert client.post(f"/api/devices/{cid}/away", headers=view, json={"days": 3}).status_code == 403
    assert client.get("/api/family", headers=view).status_code == 403                    # family can't add family
    assert client.patch(f"/api/family/{mid}", headers=owner, json={"can_control": False}).status_code == 200
    assert client.post(f"/api/devices/{cid}/commands", headers=ctrl, json={"text": "MOTOR OFF"}).status_code == 403
    assert client.delete(f"/api/family/{mid}", headers=owner).status_code == 204
    assert client.post("/api/auth/login", json={"email": "ravi.f@test.com", "password": "ravi1234", "role": "owner"}).status_code == 401
    # another owner's family can't be reached
    other = login(client, "usg1@test.com", "site1234")
    assert client.delete("/api/family/%d" % mid, headers=other).status_code == 404


def test_away_mode_pauses_schedules(client):
    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "away1")
    owner = login(client, "away1@test.com", "site1234")
    hdr = {"X-Device-Id": cid, "X-Device-Key": key}
    body = {"fw": "0.3.9", "uptime": 5, "motor": {"on": False, "fault": ""}, "thresholds": {}, "sensors": []}

    def taken(**kw):
        return [c["cmd"] for c in client.post("/api/device/report", headers=hdr, json={**body, **kw}).json()["commands"]]

    assert client.post(f"/api/devices/{cid}/schedules", headers=owner, json={"on_time": "06:00", "off_time": "06:30"}).status_code == 201
    assert taken() == ["SCHED CLEAR", "SCHED ADD 06:00 06:30"]
    assert client.post(f"/api/devices/{cid}/away", headers=owner, json={"days": 5}).status_code == 200
    assert taken() == ["SCHED CLEAR"]                              # taken off the controller, kept in the app
    assert len(client.get(f"/api/devices/{cid}/schedules", headers=owner).json()) == 1
    assert client.get(f"/api/devices/{cid}/usage", headers=owner).json()["away_until"]
    assert client.post(f"/api/devices/{cid}/schedules", headers=owner, json={"on_time": "18:00", "off_time": "18:30"}).status_code == 201
    assert taken() == ["SCHED CLEAR"]                              # a new one while away stays off the controller too
    assert client.delete(f"/api/devices/{cid}/away", headers=owner).status_code == 200
    assert taken() == ["SCHED CLEAR", "SCHED ADD 06:00 06:30", "SCHED ADD 18:00 18:30"]
    assert client.get(f"/api/devices/{cid}/usage", headers=owner).json()["away_until"] is None
    # "fill until full" is an owner command
    assert client.post(f"/api/devices/{cid}/commands", headers=owner, json={"text": "MOTOR FILL"}).status_code == 201


def test_summary_email_and_leak_check(client, monkeypatch):
    from datetime import datetime, timedelta, timezone

    from app import alerts, insights
    from app.db import SessionLocal
    from app.models import Alert, MotorEvent, Reading, User, utcnow

    monkeypatch.setattr(alerts, "SYNC_FOR_TESTS", True)
    monkeypatch.setattr(alerts, "email_ready", lambda: True)
    mails = []
    monkeypatch.setattr(alerts, "_send_email", lambda to, subject, body: mails.append((to, subject, body)) or "sent")
    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "sum1")
    owner = login(client, "sum1@test.com", "site1234")
    assert client.put("/api/me/summary", headers=owner, json={"mode": "sometimes"}).status_code == 422
    assert client.put("/api/me/summary", headers=owner, json={"mode": "daily"}).json() == {"summary": "daily"}
    assert client.put("/api/me/summary", headers=tech, json={"mode": "daily"}).status_code == 403

    # sent once a day, after 8 pm India time; weekly only on Sunday
    evening = datetime(2026, 6, 10, 15, 0, tzinfo=timezone.utc)   # Wednesday 8:30 pm IST
    with SessionLocal() as db:
        u = db.get(User, oid)
        assert insights.summary_due(u, evening - timedelta(hours=3)) is False
        assert insights.summary_due(u, evening) is True
        n = insights.send_summaries(db, evening)
        assert n >= 1 and insights.send_summaries(db, evening + timedelta(minutes=10)) == 0
        subject, text = insights.build_summary(db, db.get(User, oid), weekly=False, now=evening)
        u.summary = "weekly"
        assert insights.summary_due(u, evening + timedelta(days=1)) is False   # Thursday
        assert insights.summary_due(u, evening + timedelta(days=4)) is True    # Sunday
    assert any(m[0] == "sum1@test.com" and "daily summary" in m[1] for m in mails)
    assert "Motor ran" in text and "MC-SUM1" in text

    # leak: the overhead tank slid from 62% to 53% between 1 am and 5 am with the motor off
    morning = datetime(2026, 6, 11, 0, 30, tzinfo=timezone.utc)                # 6:00 am IST
    night = datetime(2026, 6, 10, 19, 30, tzinfo=timezone.utc)                 # 1:00 am IST
    with SessionLocal() as db:
        for i in range(9):
            db.add(Reading(controller_id=cid, sensor_id=sid, tank_type="O", level=62.0 - i, ts=night + timedelta(minutes=30 * i)))
        db.commit()
        assert insights.check_leaks(db, morning) == 1
        assert insights.check_leaks(db, morning + timedelta(minutes=10)) == 0   # once per night
        assert db.query(Alert).filter_by(controller_id=cid, kind="possible_leak").count() == 1
        # a night with the motor running is not a leak
        oid2, cid2, sid2, _ = _site(client, tech, "sum2")
        db.add(MotorEvent(controller_id=cid2, motor_on=True, mode="AUTO", reason="t", ts=night + timedelta(hours=1)))
        db.add(MotorEvent(controller_id=cid2, motor_on=False, mode="AUTO", reason="t", ts=night + timedelta(hours=2)))
        for i in range(9):
            db.add(Reading(controller_id=cid2, sensor_id=sid2, tank_type="O", level=62.0 - i, ts=night + timedelta(minutes=30 * i)))
        db.commit()
        insights.check_leaks(db, morning + timedelta(minutes=20))
        assert db.query(Alert).filter_by(controller_id=cid2, kind="possible_leak").count() == 0


def test_map_and_installation_record(client):
    tech = login(client, "tech@test.com", "tech123")
    oid, cid, sid, key = _site(client, tech, "map1")
    owner = login(client, "map1@test.com", "site1234")
    assert client.get("/api/map", headers=owner).status_code == 403
    site = next(s for s in client.get("/api/map", headers=tech).json() if s["controller_id"] == cid)
    assert site["lat"] == 15.349955 and site["lon"] == 75.13829 and site["online"] is False
    # a position the technician set wins over the one in the address
    assert client.patch(f"/api/devices/{cid}/site", headers=tech, json={"lat": 18.5204, "lon": 73.8567}).status_code == 200
    site = next(s for s in client.get("/api/map", headers=tech).json() if s["controller_id"] == cid)
    assert (site["lat"], site["lon"]) == (18.5204, 73.8567)
    rec = client.get(f"/api/devices/{cid}/record", headers=tech).json()
    assert rec["owner"]["email"] == "map1@test.com" and rec["controller"]["device_id"] == cid
    assert [s["device_id"] for s in rec["sensors"]] == [sid]
    assert client.get(f"/api/devices/{cid}/record", headers=owner).status_code == 200      # the owner can print it too
    # the address worked out from the position is kept and printed; the record carries the technician's phone
    assert client.patch(f"/api/devices/{cid}/site", headers=tech, json={"place": "Hubballi, Karnataka"}).status_code == 200
    rec = client.get(f"/api/devices/{cid}/record", headers=tech).json()
    assert rec["controller"]["place"] == "Hubballi, Karnataka" and rec["controller"]["lat"] == 18.5204
    assert "phone" in rec["technician"]
    # the owner can see who installed the system (name, phone, email) for service calls; staff have no use for it
    mine = client.get("/api/my-technician", headers=owner).json()
    assert len(mine) == 1 and mine[0]["email"] == "tech@test.com"
    assert client.get("/api/my-technician", headers=tech).status_code == 403
    # looking up an address is for staff only and refuses impossible positions
    assert client.get("/api/geo/reverse", params={"lat": 1, "lon": 1}, headers=owner).status_code == 403
    assert client.get("/api/geo/reverse", params={"lat": 91, "lon": 1}, headers=tech).status_code == 422


def test_wifi_scan_list(client, monkeypatch):
    """The technician's "Scan nearby Wi-Fi" list: Windows' output is parsed, merged by name, 2.4 GHz networks first."""
    from app.routers import usb

    sample = """SSID 1 : Home
    Authentication          : WPA2-Personal
    BSSID 1                 : aa:bb
         Signal             : 80%
         Band               : 2.4 GHz
         Channel            : 6
    BSSID 2                 : aa:cc
         Signal             : 95%
         Band               : 5 GHz
         Channel            : 36
SSID 2 : FiveOnly
    Authentication          : Open
    BSSID 1                 : dd:ee
         Signal             : 70%
         Channel            : 44
SSID 3 :
    BSSID 1                 : ff:00
         Signal             : 50%
         Channel            : 1
"""

    class R:
        returncode, stdout, stderr = 0, sample, ""
    monkeypatch.setattr(usb.sys, "platform", "win32")
    monkeypatch.setattr(usb.subprocess, "run", lambda *a, **k: R())
    nets = usb.scan_wifi()
    assert [n["ssid"] for n in nets] == ["Home", "FiveOnly"]            # hidden name skipped, 2.4 GHz first
    assert nets[0] == {"ssid": "Home", "signal": 80, "secure": True, "ghz24": True, "ghz5": True}
    assert nets[1]["ghz24"] is False and nets[1]["ghz5"] is True and nets[1]["secure"] is False

    tech = login(client, "tech@test.com", "tech123")
    assert client.get("/api/usb/wifi-scan", headers=tech).status_code == 200
    oid = client.post("/api/users", headers=tech, json={"email": "scan@test.com", "password": "scan1234", "role": "owner"}).json()["id"]
    assert client.get("/api/usb/wifi-scan", headers=login(client, "scan@test.com", "scan1234")).status_code == 403


def test_key_change_is_safe_and_wrong_key_is_visible(client):
    """A new server key that never reached the controller must not lock it out, and a controller reporting with a
    key the web app doesn't accept is flagged, so the page says "wrong key" instead of just "offline"."""
    tech = login(client, "tech@test.com", "tech123")
    key1 = client.post("/api/devices", headers=tech, json={"device_id": "MC-KEYS01"}).json()["device_key"]
    body = {"fw": "0.3.9", "uptime": 5, "motor": {"on": False, "fault": ""}, "thresholds": {}, "sensors": []}

    def report(key):
        return client.post("/api/device/report", headers={"X-Device-Id": "MC-KEYS01", "X-Device-Key": key}, json=body).status_code

    def flagged():
        return next(d for d in client.get("/api/devices?kind=motor", headers=tech).json() if d["device_id"] == "MC-KEYS01")["key_rejected"]

    assert report(key1) == 200 and flagged() is False
    key2 = client.post("/api/devices/MC-KEYS01/key", headers=tech).json()["device_key"]
    assert report(key1) == 200                      # the write of key2 never happened: the controller still works on key1
    assert report(key2) == 200                      # key2 arrives: from now on only key2 is accepted
    assert report(key1) in (401, 403) and flagged() is True
    assert report("not-a-real-key-at-all") in (401, 403)
    assert report(key2) == 200 and flagged() is False
