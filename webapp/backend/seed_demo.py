"""Fill a DEMO database with one of everything, so every login has something to show.

Use it only on a separate demo database, never on your real one:

    set DATABASE_URL=sqlite:///./demo.db
    python seed_demo.py              (with the backend running on that same database)

Demo logins (password for all: demo1234):
    technician.demo@example.com   supporter.demo@example.com   owner.demo@example.com   admin.demo@example.com (/admin/login)
Developer login: ADMIN_EMAIL / ADMIN_PASSWORD from backend/.env
"""
import math
import os
import random
from datetime import timedelta

import httpx

from app import config
from app.db import SessionLocal
from app.models import Device, MotorEvent, Reading, utcnow

if not config.DATABASE_URL.endswith("demo.db"):
    raise SystemExit("Refusing to run: set DATABASE_URL to a demo database (…/demo.db) first.")

BASE = os.getenv("API_URL", "http://localhost:8000")
PW = "demo1234"
c = httpx.Client(base_url=BASE, timeout=30)


def login(email, password):
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['token']}"}


def post(path, hdr, body, ok=(200, 201, 409)):
    r = c.post(path, headers=hdr, json=body)
    if r.status_code not in ok:
        raise SystemExit(f"{path}: {r.status_code} {r.text}")
    return r.json() if r.content else {}


dev = login(config.ADMIN_EMAIL, config.ADMIN_PASSWORD)
post("/api/users", dev, {"email": "technician.demo@example.com", "password": PW, "role": "technician", "name": "Arjun (technician)"})
post("/api/users", dev, {"email": "supporter.demo@example.com", "password": PW, "role": "supporter", "name": "Meera (supporter)"})
tech = login("technician.demo@example.com", PW)
sup = login("supporter.demo@example.com", PW)

owners = []
for name, email in (("Ravi Kumar", "owner.demo@example.com"), ("Sunita Patil", "owner2.demo@example.com")):
    post("/api/users", tech, {"email": email, "password": PW, "role": "owner", "name": name, "address": "Pune"})
owners = {u["email"]: u["id"] for u in c.get("/api/users?role=owner", headers=tech).json()}
owner_id = owners["owner.demo@example.com"]

# Developer programs a spare board that no one has yet
r = post("/api/firmware/generate", dev, {"kind": "sensor", "device_id": "SN-0SPARE"}, ok=(200, 409))
if "build" in r:
    post(f"/api/firmware/builds/{r['build']['id']}/result", dev, {"ok": True, "message": "demo"})

keys = {}
for oid, mc, sg, so, place in ((owner_id, "MC-DEMO01", "SN-DEMOG1", "SN-DEMOO1", "Ravi's house"),
                               (owners["owner2.demo@example.com"], "MC-DEMO02", "SN-DEMOG2", "SN-DEMOO2", "Sunita's house")):
    r = post("/api/devices", tech, {"device_id": mc, "owner_id": oid, "location": place})
    if r.get("device_key"):
        keys[mc] = r["device_key"]
    post("/api/devices", tech, {"device_id": sg, "owner_id": oid, "tank_type": "G", "motor_ctrl_id": mc, "location": place})
    post("/api/devices", tech, {"device_id": so, "owner_id": oid, "tank_type": "O", "motor_ctrl_id": mc, "location": place})
    c.patch(f"/api/devices/{mc}", headers=tech, json={"mark_installed": True})

# A week of history for MC-DEMO01, written straight to the demo database
now = utcnow()
with SessionLocal() as db:
    if not db.query(Reading).filter(Reading.controller_id == "MC-DEMO01").count():
        oh, on = 60.0, False
        t = now - timedelta(days=7)
        while t < now - timedelta(minutes=5):
            hour = (t.hour + 5.5) % 24  # IST
            use = 0.9 if 6 <= hour <= 9 or 18 <= hour <= 21 else 0.2
            oh += (3.2 if on else 0) - use + random.uniform(-0.2, 0.2)
            if not on and oh < 30:
                on = True
                db.add(MotorEvent(controller_id="MC-DEMO01", motor_on=True, mode="AUTO", reason="overhead low", ts=t))
            elif on and oh >= 95:
                on = False
                db.add(MotorEvent(controller_id="MC-DEMO01", motor_on=False, mode="AUTO", reason="tank full", ts=t))
            oh = max(0, min(100, oh))
            g = 70 + 15 * math.sin(t.timestamp() / 40000)
            db.add(Reading(controller_id="MC-DEMO01", sensor_id="SN-DEMOO1", tank_type="O", level=round(oh, 1), distance_mm=900, rssi=-60, ts=t))
            db.add(Reading(controller_id="MC-DEMO01", sensor_id="SN-DEMOG1", tank_type="G", level=round(g, 1), distance_mm=500, rssi=-55, ts=t))
            t += timedelta(minutes=20)
        db.add(MotorEvent(controller_id="MC-DEMO01", motor_on=True, mode="SCHEDULE", reason="schedule 06:00", ts=now - timedelta(days=1, hours=3)))
        db.add(MotorEvent(controller_id="MC-DEMO01", motor_on=False, mode="SCHEDULE", reason="schedule end", ts=now - timedelta(days=1, hours=2, minutes=30)))
        db.commit()

# Live status: controllers report now (MC-DEMO01 running, MC-DEMO02 resting)
for mc, key, oh, g, on in (("MC-DEMO01", keys.get("MC-DEMO01"), 58.0, 72.0, True), ("MC-DEMO02", keys.get("MC-DEMO02"), 91.0, 15.0, False)):
    if not key:
        continue
    n = mc[-1]
    c.post("/api/device/report", headers={"X-Device-Id": mc, "X-Device-Key": key}, json={
        "fw": "0.1.0", "uptime": 3600, "wifi_rssi": -58,
        "motor": {"on": on, "mode": "AUTO", "reason": "overhead low" if on else "tank full"},
        "thresholds": {"low": 30, "high": 95, "gmin": 20, "maxrun": 90, "minoff": 3},
        "sensors": [
            {"id": f"SN-DEMOO{n}", "type": "O", "seq": 99, "level": oh, "distance_mm": 820, "rssi": -61, "age_s": 12},
            {"id": f"SN-DEMOG{n}", "type": "G", "seq": 99, "level": g, "distance_mm": 430, "rssi": -54, "age_s": 9,
             "flags": 0},
        ],
    }).raise_for_status()

owner = login("owner.demo@example.com", PW)
if not c.get("/api/devices/MC-DEMO01/schedules", headers=owner).json():
    post("/api/devices/MC-DEMO01/schedules", owner, {"on_time": "06:00", "off_time": "06:30"})
if not c.get("/api/issues", headers=owner).json():
    post("/api/issues", owner, {"title": "Motor not starting", "description": "Since morning", "controller_id": "MC-DEMO01"})
    post("/api/issues", tech, {"title": "Sensor not linking", "owner_id": owners["owner2.demo@example.com"], "controller_id": "MC-DEMO02"})
# A demo Admin (runs the whole service). Made straight in the database: only an admin can make an admin.
from app.models import User as _User  # noqa: E402
from app.security import hash_secret as _hash  # noqa: E402
with SessionLocal() as _db:
    if not _db.query(_User).filter(_User.email == "admin.demo@example.com").first():
        _db.add(_User(email="admin.demo@example.com", password_hash=_hash(PW), name="Asha (admin)", role="admin"))
        _db.commit()
print("Demo data ready.")
