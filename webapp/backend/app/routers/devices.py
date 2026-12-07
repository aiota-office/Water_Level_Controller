"""Devices, remote commands (OTA config), schedules, readings and motor history."""
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import (Page, current_user, get_visible_controller, page_params, paginate, require_control, require_roles,
                    visible_devices_query)
from ..models import Command, Device, MotorEvent, Reading, Schedule, User, utcnow
from ..schemas import (
    CommandIn, CommandOut, DeviceCreate, DeviceCreated, DeviceOut, DeviceUpdate,
    DeviceEventOut, MotorEventOut, ReadingOut, ScheduleIn, ScheduleOut, WifiIn,
)
from ..security import hash_secret, mask_command, new_device_key

router = APIRouter(prefix="/devices", tags=["devices"])

MAX_SCHEDULES = 4  # same limit as the firmware

# Commands each role may send to a motor controller (same words as the USB serial commands).
OWNER_COMMANDS = {"MOTOR ON", "MOTOR OFF", "MODE AUTO", "MOTOR FILL"}
STAFF_PREFIXES = (
    "SET USER ", "SET EMAIL ", "SET SSID ", "SET PASS ", "SET NET ", "SET LOW ", "SET HIGH ",
    "SET GMIN ", "SET MAXRUN ", "SET MINOFF ", "SET NORISE ", "SENSOR ADD ", "SENSOR DEL ",
    "SCHED ADD ", "SCHED DEL ", "TEST RELAY ", "SET SERVER ", "SET KEY ",
    "SET MOTORTYPE ", "SET PULSE ", "SET MQTT ", "SET MQTTUSER ", "SET MQTTPASS ", "SET MQTTID ", "SET MQTTBASE ",
    "SET SSID2 ", "SET PASS2 ",
)
def away_now(dev: Device) -> bool:
    """The owner is on holiday: schedules are paused until this time."""
    until = (dev.settings or {}).get("away_until")
    try:
        return bool(until) and datetime.fromisoformat(until) > utcnow()
    except ValueError:
        return False


WIFI2_MIN_FW = (0, 3, 8)   # controllers from this version can keep a second Wi-Fi network
STAFF_EXACT = OWNER_COMMANDS | {"FAULT RESET", "SCHED CLEAR", "REBOOT"}
DEVELOPER_EXTRA = {"RESET YES"}

# Energy meter and flow meter settings (controller firmware 0.3.14+): on/off words and numbers inside a safe range
METER_SWITCHES = {"SET METER ON", "SET METER OFF", "SET FLOW ON", "SET FLOW OFF"}
METER_LIMITS = {"VMIN": (0, 300), "VMAX": (0, 300), "AMAX": (0, 100), "DRYAMPS": (0, 50), "FLOWK": (1, 10000)}   # 0 = limit off (not for FLOWK)
_METER_NUMBER = re.compile(r"^SET (VMIN|VMAX|AMAX|DRYAMPS|FLOWK) (\d{1,5}(?:\.\d{1,2})?)$", re.IGNORECASE)


def meter_command(text: str) -> str | None:
    """The command in its fixed upper-case form when it is a valid meter / flow setting, otherwise None."""
    up = text.strip().upper()
    if up in METER_SWITCHES:
        return up
    m = _METER_NUMBER.match(up)
    if m:
        lo, hi = METER_LIMITS[m.group(1)]
        if lo <= float(m.group(2)) <= hi:
            return up
    return None


def as_aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)  # SQLite returns naive times
    return dt


def to_out(dev: Device, cls=DeviceOut, **extra):
    out = cls.model_validate(dev, from_attributes=True)
    seen = as_aware(dev.last_seen)
    out.online = bool(seen and (utcnow() - seen).total_seconds() < config.OFFLINE_AFTER_SECONDS)
    for k, v in extra.items():
        setattr(out, k, v)
    if dev.kind == "motor":
        from .device_api import key_rejected_recently
        out.key_rejected = key_rejected_recently(dev.device_id)   # reaching us, but with a key we don't accept
    return out


def command_allowed(role: str, text: str) -> bool:
    up = text.upper()
    if role == "owner":
        return up in OWNER_COMMANDS
    if up in STAFF_EXACT or up.startswith(STAFF_PREFIXES) or meter_command(text) is not None:
        return True
    return role == "developer" and up in DEVELOPER_EXTRA


def queue_command(db: Session, controller_id: str, text: str, user: User) -> Command:
    cmd = Command(controller_id=controller_id, text=text, created_by_id=user.id)
    db.add(cmd)
    from ..mqtt_bridge import note_queued
    note_queued(db, controller_id)  # on MQTT the command goes out as soon as this is committed
    return cmd


def _check_owner(db: Session, user: User, owner_id: int | None) -> None:
    if owner_id is None:
        return
    owner = db.get(User, owner_id)
    if owner is None or owner.role != "owner":
        raise HTTPException(400, "owner_id is not an owner account")
    if user.role == "technician" and owner.created_by_id != user.id:
        raise HTTPException(403, "You can only assign devices to owners you created")


# ---------- devices ----------

@router.get("", response_model=list[DeviceOut])
def list_devices(response: Response, kind: str | None = None, owner_id: int | None = None, watch: bool = False,
                 page: Page = Depends(page_params()),
                 user: User = Depends(current_user), db: Session = Depends(get_db)):
    """`owner_id` limits the list to one user's devices. `watch=1` says someone is looking at the live levels, so the
    controllers report quickly (like the owner's live dashboard does)."""
    q = visible_devices_query(user)
    if kind:
        q = q.where(Device.kind == kind)
    if owner_id is not None:
        q = q.where(Device.owner_id == owner_id)
    devs = paginate(db, q.order_by(Device.id), page, response)
    if watch:
        from .device_api import mark_watched
        for d in devs:
            if d.kind == "motor":
                mark_watched(d.device_id)
    return [to_out(d) for d in devs]


@router.get("/available")
def available_devices(user: User = Depends(require_roles("developer", "technician", "supporter")), db: Session = Depends(get_db)):
    """Boards the Developer programmed that nobody has yet: the ones a technician can add to a user."""
    q = select(Device).where(Device.programmed_at.is_not(None), Device.owner_id.is_(None), Device.technician_id.is_(None))
    return [{"device_id": d.device_id, "kind": d.kind, "fw_version": d.fw_version, "programmed_at": d.programmed_at,
             "last_seen": d.last_seen} for d in db.scalars(q.order_by(Device.programmed_at.desc())).all()]


@router.post("", response_model=DeviceCreated, status_code=201)
def register_device(
    body: DeviceCreate,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    device_id = body.device_id.upper()
    kind = "motor" if device_id.startswith("MC-") else "sensor"
    if kind == "sensor" and body.tank_type is None:
        raise HTTPException(400, "Sensor needs tank_type G (ground), O (overhead) or X (other)")
    _check_owner(db, user, body.owner_id)
    key = new_device_key() if kind == "motor" else None

    existing = db.scalars(select(Device).where(Device.device_id == device_id)).first()
    if existing is not None:
        # Programmed by the Developer login and not given to anyone yet: this registration claims it.
        if existing.programmed_at is None or existing.owner_id is not None or existing.technician_id is not None:
            raise HTTPException(409, "Device ID already registered")
        existing.tank_type = body.tank_type if kind == "sensor" else None
        existing.motor_ctrl_id = body.motor_ctrl_id.upper() if (kind == "sensor" and body.motor_ctrl_id) else None
        existing.network_id = body.network_id
        existing.owner_id = body.owner_id
        existing.technician_id = user.id if user.role == "technician" else None
        existing.key_hash = hash_secret(key) if key else None
        existing.location = body.location
        db.commit()
        db.refresh(existing)
        return to_out(existing, DeviceCreated, device_key=key)

    dev = Device(
        device_id=device_id,
        kind=kind,
        tank_type=body.tank_type if kind == "sensor" else None,
        motor_ctrl_id=body.motor_ctrl_id.upper() if (kind == "sensor" and body.motor_ctrl_id) else None,
        network_id=body.network_id,
        owner_id=body.owner_id,
        technician_id=user.id if user.role == "technician" else None,
        key_hash=hash_secret(key) if key else None,
        location=body.location,
        settings={},
        status={},
    )
    db.add(dev)
    db.commit()
    db.refresh(dev)
    return to_out(dev, DeviceCreated, device_key=key)


@router.get("/{device_id}", response_model=DeviceOut)
def get_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = db.scalars(visible_devices_query(user).where(Device.device_id == device_id.upper())).first()
    if dev is None:
        raise HTTPException(404, "Device not found")
    return to_out(dev)


@router.patch("/{device_id}", response_model=DeviceOut)
def update_device(
    device_id: str,
    body: DeviceUpdate,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    dev = db.scalars(visible_devices_query(user).where(Device.device_id == device_id.upper())).first()
    if dev is None:
        raise HTTPException(404, "Device not found")
    if body.owner_id is not None:
        _check_owner(db, user, body.owner_id)
        dev.owner_id = body.owner_id
    if body.tank_type is not None and dev.kind == "sensor":
        dev.tank_type = body.tank_type
    if body.motor_ctrl_id is not None and dev.kind == "sensor":
        dev.motor_ctrl_id = body.motor_ctrl_id.upper()
    if body.network_id is not None:
        dev.network_id = body.network_id
    if body.location is not None:
        dev.location = body.location
    if body.settings is not None:
        dev.settings = {**(dev.settings or {}), **body.settings}
    if body.mark_installed:
        dev.installed_at = utcnow()
        if user.role == "technician":
            dev.technician_id = user.id
    db.commit()
    db.refresh(dev)
    return to_out(dev)


def wipe_device_history(db: Session, dev: Device) -> None:
    """Remove what a device recorded for its user: readings, motor events, commands, schedules, last status."""
    from ..models import Issue
    if dev.kind == "motor":
        cid = dev.device_id
        for model, col in ((Reading, Reading.controller_id), (MotorEvent, MotorEvent.controller_id),
                           (Command, Command.controller_id), (Schedule, Schedule.controller_id)):
            for row in db.scalars(select(model).where(col == cid)):
                db.delete(row)
        for sensor in db.scalars(select(Device).where(Device.motor_ctrl_id == cid)):
            sensor.motor_ctrl_id = None
        for issue in db.scalars(select(Issue).where(Issue.controller_id == cid)):
            issue.controller_id = None
    else:
        for row in db.scalars(select(Reading).where(Reading.sensor_id == dev.device_id)):
            db.delete(row)
    dev.status = {}
    dev.settings = {}
    dev.last_seen = None


def release_device(db: Session, dev: Device) -> None:
    """Back to the unassigned pool, like a freshly programmed board: no user, no history, old server key void."""
    wipe_device_history(db, dev)
    dev.owner_id = None
    dev.technician_id = None
    dev.installed_at = None
    dev.key_hash = None
    dev.location = ""
    if dev.programmed_at is None:
        dev.programmed_at = utcnow()  # so any technician can register it again


@router.delete("/{device_id}", status_code=204)
def delete_device(
    device_id: str,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    """Delete a device and everything it recorded. Developers delete only boards no user has yet."""
    q = select(Device) if user.role == "developer" else visible_devices_query(user)
    dev = db.scalars(q.where(Device.device_id == device_id.upper())).first()
    if dev is None:
        raise HTTPException(404, "Device not found")
    if user.role == "developer" and dev.owner_id is not None:
        raise HTTPException(400, "This device belongs to a user. A technician removes it from the user first.")
    wipe_device_history(db, dev)
    db.delete(dev)
    db.commit()


@router.post("/{device_id}/key", response_model=DeviceCreated)
def new_key(
    device_id: str,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    """Make a new server key for a motor controller (old key stops working)."""
    dev = get_visible_controller(db, user, device_id.upper())
    key = new_device_key()
    dev.prev_key_hash = dev.key_hash     # the old key keeps working until the controller reports with the new one
    dev.key_hash = hash_secret(key)
    db.commit()
    return to_out(dev, DeviceCreated, device_key=key)


@router.post("/{device_id}/usb-status", response_model=DeviceOut)
def usb_status(
    device_id: str,
    body: dict,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    """Status the technician just read from the board over USB (the firmware's JSON line).
    Fills in levels, motor and linked sensors. It does NOT make the controller 'online': online means it is
    reporting to this web app over Wi-Fi by itself, which a USB read says nothing about."""
    dev = db.scalars(visible_devices_query(user).where(Device.device_id == device_id.upper())).first()
    if dev is None:
        raise HTTPException(404, "Device not found")
    if str(body.get("deviceId", "")).upper() != dev.device_id:
        raise HTTPException(400, f"The board on USB is {body.get('deviceId') or 'unknown'}, not {dev.device_id}")
    now = utcnow()
    if body.get("fw"):
        dev.fw_version = str(body["fw"])[:20]
    if dev.kind == "motor":
        th = body.get("thresholds") or {}
        m = body.get("motor") or {}
        sensors = []
        for s in body.get("sensors") or []:
            sid = str(s.get("id", "")).upper()
            t = "G" if str(s.get("type", "")).upper().startswith("G") else "O"
            level = s.get("level")
            # keep the board's own "online" and "age" (-1 = never heard over LoRa); never invent them
            sensors.append({"id": sid, "type": t, "level": level if level is not None else -1,
                            "rssi": s.get("rssi", 0), "flags": s.get("flags", 0),
                            "distance_mm": s.get("distance_mm", 0), "age_s": s.get("age_s", -1),
                            "online": bool(s.get("online"))})
            if s.get("online"):
                sensor = db.scalars(select(Device).where(Device.device_id == sid)).first()
                if sensor is not None:
                    sensor.last_seen = now
        prev = dev.status or {}
        dev.status = {
            **prev,
            "motor": {"on": bool(m.get("on")), "mode": "PAUSED" if m.get("autoPaused") else "AUTO",
                      "reason": m.get("reason", ""), "fault": m.get("fault", ""),
                      "type": m.get("type", ""), "pulseMs": m.get("pulseMs")},
            "thresholds": {"low": th.get("ohLow"), "high": th.get("ohHigh"), "gmin": th.get("gndMin"),
                           "maxrun": th.get("maxRunMin"), "minoff": th.get("minOffMin")},
            "sensors": sensors,
            "wifi": body.get("wifi") or {},
            "server": body.get("server") or {},
            "mqtt": body.get("mqtt") or {},
            "via": "usb",
            "usb_at": now.isoformat(),
            "fw": str(body.get("fw", ""))[:20],
        }
    else:
        dev.status = {**(dev.status or {}), "level": body.get("levelPct"), "distance_cm": body.get("distanceCm"),
                      "flags": body.get("flags", 0), "configured": body.get("configured"), "via": "usb",
                      "usb_at": now.isoformat(), "tank_height_cm": body.get("tankHeightCm"),
                      "offset_cm": body.get("offsetCm"), "us": body.get("us")}
        # The board is what really measures: fill in what the web app doesn't know yet (never overwrite)
        settings = dict(dev.settings or {})
        if not settings.get("height_cm") and (body.get("tankHeightCm") or 0) > 0:
            settings["height_cm"] = body["tankHeightCm"]
        if settings.get("offset_cm") in (None, "") and body.get("offsetCm") is not None:
            settings["offset_cm"] = body["offsetCm"]
        dev.settings = settings
        mc = str(body.get("motorCtrlId") or "").upper()
        if not dev.motor_ctrl_id and mc.startswith("MC-"):
            dev.motor_ctrl_id = mc
        if body.get("sensorType"):
            kind_word = str(body["sensorType"]).upper()
            dev.tank_type = "G" if kind_word.startswith("G") else "X" if kind_word.startswith("OTHER") else "O"
    db.commit()
    db.refresh(dev)
    return to_out(dev)


# ---------- commands (OTA configuration and manual motor control) ----------

@router.get("/{device_id}/commands", response_model=list[CommandOut])
def list_commands(device_id: str, response: Response, page: Page = Depends(page_params(default=50, maximum=200)),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    q = select(Command).where(Command.controller_id == dev.device_id).order_by(Command.id.desc())
    return paginate(db, q, page, response)


@router.get("/{device_id}/live")
def live(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everything the owner's live dashboard needs in one call. Polling it also asks the controller
    to report every few seconds instead of every 30 s (firmware 0.2.4+), so levels and motor state are live."""
    from .device_api import LIVE_INTERVAL_S, REPORT_INTERVAL_S, mark_watched
    from .stats import _motor_minutes
    dev = get_visible_controller(db, user, device_id.upper())
    mark_watched(dev.device_id)
    now = utcnow()
    seen = as_aware(dev.last_seen)

    motor_cmds = db.scalars(
        select(Command).where(Command.controller_id == dev.device_id, Command.text.in_(sorted(OWNER_COMMANDS | {"FAULT RESET"})))
        .order_by(Command.id.desc()).limit(6)
    ).all()

    # Are the schedules on the controller? Look at the commands since the last SCHED CLEAR.
    sched_cmds = db.scalars(
        select(Command).where(Command.controller_id == dev.device_id, Command.text.like("SCHED %"))
        .order_by(Command.id.desc()).limit(12)
    ).all()
    batch = []
    for c in sched_cmds:  # newest first, up to and including the latest SCHED CLEAR
        if c.result == "replaced by newer schedule":
            continue
        batch.append(c)
        if c.text == "SCHED CLEAR":
            break
    if not batch:
        sync = {"state": "none"}
    elif any(c.status == "failed" for c in batch):
        bad = next(c for c in batch if c.status == "failed")
        sync = {"state": "failed", "text": bad.result or "the controller refused a schedule"}
    elif any(c.status in ("pending", "sent") for c in batch):
        sync = {"state": "waiting", "since": min(c.created_at for c in batch)}
    else:
        sync = {"state": "synced", "at": max((c.done_at for c in batch if c.done_at), default=None)}

    day_start = now.astimezone().replace(hour=0, minute=0, second=0, microsecond=0)
    events = db.scalars(
        select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= day_start - timedelta(days=1))
        .order_by(MotorEvent.ts)
    ).all()
    minutes, starts = _motor_minutes(events, day_start, now)
    fw = tuple(int(x) for x in (dev.fw_version or "0").split(".")[:3] if x.isdigit())

    def num(v):
        try:
            return float(v) if v not in (None, "") else None
        except (TypeError, ValueError):
            return None

    # Tank sizes the technician saved for this controller's sensors (sensors don't send them over LoRa)
    tanks = [
        {"sensor_id": s.device_id, "tank_type": s.tank_type, "height_cm": num((s.settings or {}).get("height_cm")),
         "offset_cm": num((s.settings or {}).get("offset_cm")), "calibrate": (s.settings or {}).get("calibrate"),
         "scale": num((s.settings or {}).get("scale")), "trim": num((s.settings or {}).get("trim")),
         "label": str((s.settings or {}).get("label") or "")[:40]}
        for s in db.scalars(select(Device).where(Device.kind == "sensor", Device.motor_ctrl_id == dev.device_id))
    ]
    return {
        "tanks": tanks,
        "device": to_out(dev),
        "seen_ago_s": round((now - seen).total_seconds()) if seen else None,
        "report_every_s": LIVE_INTERVAL_S if fw >= (0, 2, 4) else REPORT_INTERVAL_S,
        "commands": [CommandOut.model_validate(c, from_attributes=True) for c in motor_cmds],
        "schedule_sync": sync,
        "wifi": _wifi_view(db, dev, fw),
        "today": {"minutes": minutes, "starts": starts},
        "last_events": [MotorEventOut.model_validate(e, from_attributes=True) for e in events[-5:][::-1]],
    }


def _wifi_view(db: Session, dev: Device, fw: tuple) -> dict:
    """What the Wi-Fi card shows: the network the controller is on, the spare one, and how the latest change went."""
    st = dev.status or {}
    out = {"connected_to": st.get("wifi_ssid") or None, "spare": st.get("wifi_spare") or None,
           "supported": fw >= WIFI2_MIN_FW, "change": None}
    last = db.scalars(select(Command).where(Command.controller_id == dev.device_id, Command.text.like("SET SSID2 %"))
                      .order_by(Command.id.desc())).first()
    if last is None or last.text.endswith(" -"):
        return out
    after = db.scalars(select(Command).where(Command.controller_id == dev.device_id, Command.id > last.id,
                                              Command.text.like("SET PASS2 %")).order_by(Command.id)).first()
    parts = [last] + ([after] if after else [])
    if any(c.status == "failed" for c in parts):
        state = "failed"
    elif all(c.status == "done" for c in parts) and after is not None:
        state = "saved"
    else:
        state = "waiting"
    ssid = last.text[len("SET SSID2 "):]
    out["change"] = {"ssid": ssid, "state": state, "result": next((c.result for c in parts if c.status == "failed"), ""),
                     "at": last.created_at, "joined": bool(out["connected_to"] and out["connected_to"] == ssid)}
    return out


def _queue_wifi(db: Session, dev: Device, user: User, ssid: str | None, password: str = "") -> None:
    """SET SSID2 + SET PASS2 (or SET SSID2 - to forget it), replacing any of these still waiting."""
    for old in db.scalars(select(Command).where(
            Command.controller_id == dev.device_id, Command.status == "pending",
            (Command.text.like("SET SSID2 %")) | (Command.text.like("SET PASS2 %")))):
        old.status, old.result, old.done_at = "failed", "replaced by newer Wi-Fi details", utcnow()
        old.text = mask_command(old.text)
    queue_command(db, dev.device_id, f"SET SSID2 {ssid}" if ssid else "SET SSID2 -", user)
    if ssid:
        db.flush()   # keep the order: name first, then password
        queue_command(db, dev.device_id, f"SET PASS2 {password or '-'}", user)


@router.post("/{device_id}/wifi", status_code=201)
def set_wifi(device_id: str, body: WifiIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Give the controller a second Wi-Fi network (the router's new name or password). It keeps the old one and
    joins the new one by itself when the old one isn't there, so a wrong password can't cut it off."""
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    fw = tuple(int(x) for x in (dev.fw_version or "0").split(".")[:3] if x.isdigit())
    if fw < WIFI2_MIN_FW:
        raise HTTPException(409, "This controller's software is too old to take a second Wi-Fi from the app. "
                                 "It needs version 0.3.8 or newer (ask your technician to update it).")
    _queue_wifi(db, dev, user, body.ssid, body.password)
    db.commit()
    return {"ok": True}


@router.delete("/{device_id}/wifi")
def forget_wifi(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Remove the controller's second Wi-Fi network."""
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    _queue_wifi(db, dev, user, None)
    db.commit()
    return {"ok": True}


@router.post("/{device_id}/commands", response_model=CommandOut, status_code=201)
def send_command(device_id: str, body: CommandIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    text = " ".join(body.text.split())
    if text.upper() in STAFF_EXACT | DEVELOPER_EXTRA:
        text = text.upper()  # fixed commands; values like SSID / PASS keep their case
    elif meter_command(text):
        text = meter_command(text)
    if not command_allowed(user.role, text):
        raise HTTPException(403, f"'{text}' is not allowed for a {user.role}")
    if text.startswith("MOTOR "):
        # Only the latest ON/OFF press counts: an older one still waiting would undo it
        for old in db.scalars(select(Command).where(
                Command.controller_id == dev.device_id, Command.status == "pending", Command.text.like("MOTOR %"))):
            old.status = "failed"
            old.result = "replaced by a newer button press"
    cmd = queue_command(db, dev.device_id, text, user)
    db.commit()
    db.refresh(cmd)
    return cmd


# ---------- schedules ----------

def _sync_schedules(db: Session, dev: Device, user: User) -> None:
    """Replace the controller's schedule list: cancel waiting schedule commands, then SCHED CLEAR + SCHED ADD."""
    for old in db.scalars(
        select(Command).where(
            Command.controller_id == dev.device_id, Command.status == "pending", Command.text.like("SCHED %")
        )
    ):
        old.status = "failed"
        old.result = "replaced by newer schedule"
    queue_command(db, dev.device_id, "SCHED CLEAR", user)
    if away_now(dev):
        return   # on holiday: the schedules stay saved here and go back on the controller when the owner is back
    for s in db.scalars(select(Schedule).where(Schedule.controller_id == dev.device_id).order_by(Schedule.on_time)):
        queue_command(db, dev.device_id, f"SCHED ADD {s.on_time} {s.off_time}", user)


@router.get("/{device_id}/schedules", response_model=list[ScheduleOut])
def list_schedules(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    q = select(Schedule).where(Schedule.controller_id == dev.device_id).order_by(Schedule.on_time)
    return db.scalars(q).all()


@router.post("/{device_id}/schedules", response_model=ScheduleOut, status_code=201)
def add_schedule(device_id: str, body: ScheduleIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    if body.on_time == body.off_time:
        raise HTTPException(400, "ON and OFF time must be different")
    count = len(db.scalars(select(Schedule.id).where(Schedule.controller_id == dev.device_id)).all())
    if count >= MAX_SCHEDULES:
        raise HTTPException(400, "Maximum 4 schedules")
    s = Schedule(controller_id=dev.device_id, on_time=body.on_time, off_time=body.off_time, created_by_id=user.id)
    db.add(s)
    db.flush()
    _sync_schedules(db, dev, user)
    db.commit()
    db.refresh(s)
    return s


@router.delete("/{device_id}/schedules/{schedule_id}", status_code=204)
def delete_schedule(device_id: str, schedule_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    s = db.get(Schedule, schedule_id)
    if s is None or s.controller_id != dev.device_id:
        raise HTTPException(404, "Schedule not found")
    db.delete(s)
    db.flush()
    _sync_schedules(db, dev, user)
    db.commit()


# ---------- history for dashboards and analytics ----------

@router.get("/{device_id}/readings", response_model=list[ReadingOut])
def readings(device_id: str, hours: int = 24, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    since = utcnow() - timedelta(hours=min(max(hours, 1), 24 * 31))
    q = select(Reading).where(Reading.controller_id == dev.device_id, Reading.ts >= since).order_by(Reading.ts)
    rows = db.scalars(q).all()
    # Keep charts light: at most ~600 points per tank, evenly spaced, always keeping the latest one
    out = []
    for tank in ("O", "G"):
        pts = [r for r in rows if r.tank_type == tank]
        step = max(1, len(pts) // 600)
        thin = pts[::step]
        if pts and thin[-1] is not pts[-1]:
            thin.append(pts[-1])
        out.extend(thin)
    out.sort(key=lambda r: r.ts)
    return out


@router.get("/{device_id}/log", response_model=list[DeviceEventOut])
def controller_log(device_id: str, response: Response, days: int = 7,
                   page: Page = Depends(page_params(default=300, maximum=1000)),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The controller's own event log (firmware 0.3.6+), newest first: also what happened while it was offline."""
    from ..models import DeviceEvent
    dev = get_visible_controller(db, user, device_id.upper())
    since = utcnow() - timedelta(days=min(max(days, 1), 90))
    q = (select(DeviceEvent).where(DeviceEvent.controller_id == dev.device_id, DeviceEvent.ts >= since)
         .order_by(DeviceEvent.ts.desc(), DeviceEvent.n.desc()))
    return paginate(db, q, page, response)


@router.get("/{device_id}/events", response_model=list[MotorEventOut])
def events(device_id: str, response: Response, days: int = 7,
           page: Page = Depends(page_params(default=5000, maximum=5000)),
           user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    since = utcnow() - timedelta(days=min(max(days, 1), 90))
    q = (
        select(MotorEvent)
        .where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= since)
        .order_by(MotorEvent.ts)
    )
    return paginate(db, q, page, response)
