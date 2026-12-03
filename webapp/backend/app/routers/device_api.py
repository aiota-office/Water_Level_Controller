"""The motor controller's link over Wi-Fi: MQTT (see mqtt_bridge.py), or this HTTP endpoint as a fallback.

POST /api/device/report
Headers: X-Device-Id: MC-xxxxxx   X-Device-Key: <key from registration>
Body:    see schemas.DeviceReport
Reply:   {"commands": [{"id": 7, "cmd": "SET LOW 30"}], "interval_s": 30}

The controller runs the commands exactly like USB serial commands and reports
the result in "acks" on its next call.
"""
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Command, Device, DeviceEvent, MeterSample, MotorEvent, Reading, utcnow
from ..schemas import DeviceReport
from ..security import mask_command, verify_secret

router = APIRouter(prefix="/device", tags=["device link"])

REPORT_INTERVAL_S = 30
LIVE_INTERVAL_S = 5        # while someone has the live dashboard open (firmware 0.2.4+ follows interval_s)
LIVE_HOLD_S = 45           # stay fast this long after the dashboard last asked
MAX_COMMANDS_PER_REPLY = 5
KEEP_DELTA_PCT = 0.5       # a sensor reading is stored when the level moved by this much ...
KEEP_EVERY_S = 60          # ... or when this long has passed since the last stored one
METER_EVERY_S = 60         # energy / flow meter readings: one a minute, plus at each motor start and stop

_watched: dict[str, float] = {}  # controller ID -> time.monotonic() when a live dashboard last polled it


_held: dict[str, float] = {}     # controller ID -> time.monotonic() until which it gets no answer (rollback test)


def hold_replies(controller_id: str, seconds: float) -> None:
    """Rollback test: don't answer this controller's reports for a while, so a new firmware on trial can't
    confirm itself and must go back to the previous version. 0 ends it."""
    if seconds > 0:
        _held[controller_id.upper()] = time.monotonic() + seconds
    else:
        _held.pop(controller_id.upper(), None)


def replies_held(controller_id: str) -> bool:
    return time.monotonic() < _held.get(controller_id.upper(), 0)


def mark_watched(controller_id: str) -> None:
    _watched[controller_id.upper()] = time.monotonic()


def is_watched(controller_id: str) -> bool:
    return time.monotonic() - _watched.get(controller_id.upper(), -1e9) < LIVE_HOLD_S


@router.post("/report")
def report(
    body: DeviceReport,
    x_device_id: str = Header(...),
    x_device_key: str = Header(...),
    db: Session = Depends(get_db),
):
    reply = process_report(db, x_device_id, x_device_key, body)
    if reply is None:
        raise HTTPException(401, "Unknown device or wrong key")
    if reply.get("silent"):
        raise HTTPException(503, "Rollback test: no answer for now")
    return reply


@router.get("/firmware/{token}")
def firmware_download(token: str):
    """The controller downloads its update here (link sent in its OTA command, valid 30 minutes).
    No login: the long random token is the permission, and the controller checks the MD5 before installing."""
    from fastapi.responses import FileResponse
    from .firmware import ota_file
    f = ota_file(token)
    if f is None:
        raise HTTPException(404, "Unknown or expired update link")
    return FileResponse(f["path"], media_type="application/octet-stream", filename=f"{f['device_id']}.bin",
                        headers={"x-MD5": f["md5"]})


RESEND_AFTER_S = 20       # a pushed command not taken by then was lost (e.g. sent while the controller reconnected)
MAX_SENDS = 5
GIVE_UP_AFTER_S = 15 * 60


def retry_lost(db: Session, controller_id: str, last_cmd: int) -> None:
    """Commands marked "sent" that the controller never confirmed (firmware 0.3.3+ reports the newest command
    it took). Over MQTT / AIOTA a command pushed while the controller is briefly offline is dropped, so:
      - taken (ID <= last_cmd) but the reply was lost, e.g. it restarted: done
      - not taken: send it again (the controller skips anything it already took), up to MAX_SENDS times."""
    from .devices import as_aware
    now = utcnow()
    for cmd in db.scalars(select(Command).where(Command.controller_id == controller_id, Command.status == "sent")):
        if cmd.status != "sent":
            continue  # settled earlier in this report (not flushed yet), e.g. a finished update over Wi-Fi
        if cmd.id <= last_cmd:
            if cmd.text.startswith("OTA "):
                continue  # an update restarts the controller before it can reply: ota_progress settles it
            cmd.status, cmd.done_at = "done", now
            cmd.result = "done (the controller's reply was lost)"
            cmd.text = mask_command(cmd.text)
            continue
        waited = (now - as_aware(cmd.sent_at)).total_seconds() if cmd.sent_at else RESEND_AFTER_S
        if waited < RESEND_AFTER_S:
            continue
        sends = int(cmd.result[len("sends "):]) if (cmd.result or "").startswith("sends ") else 1
        if sends >= MAX_SENDS or (now - as_aware(cmd.created_at)).total_seconds() > GIVE_UP_AFTER_S:
            cmd.status, cmd.result, cmd.done_at = "failed", "the controller never received it (it was offline)", now
            cmd.text = mask_command(cmd.text)
        else:
            cmd.status, cmd.result = "pending", f"sends {sends + 1}"   # picked up again just below
    db.flush()  # the session doesn't flush by itself: take_pending must see these as pending


def take_pending(db: Session, controller_id: str) -> list[dict]:
    """Mark the oldest waiting commands as sent and return them (the caller commits)."""
    now = utcnow()
    pending = db.scalars(
        select(Command)
        .where(Command.controller_id == controller_id, Command.status == "pending")
        .order_by(Command.id)
        .limit(MAX_COMMANDS_PER_REPLY)
    ).all()
    for cmd in pending:
        cmd.status = "sent"
        cmd.sent_at = now
    base = cmd_base(db, controller_id)
    return [{"id": c.id + base, "cmd": c.text} for c in pending]


def cmd_base(db: Session, controller_id: str) -> int:
    """What is added to command IDs on the way to this controller (see Device.cmd_base)."""
    dev = db.scalars(select(Device).where(Device.device_id == controller_id, Device.kind == "motor")).first()
    return (dev.cmd_base or 0) if dev else 0


def renumber_if_behind(db: Session, dev: Device, last_cmd: int | None) -> int | None:
    """The controller says it already took command N, but this server never sent anything that high: the
    database is newer than the controller's memory (e.g. a fresh database), so every new command would be
    skipped as "already done". Number the following commands after N. Returns the old base if it changed."""
    if last_cmd is None:
        return None
    base = dev.cmd_base or 0
    newest = db.scalar(select(func.max(Command.id)).where(
        Command.controller_id == dev.device_id, Command.sent_at.is_not(None))) or 0
    if last_cmd <= newest + base:
        return None
    dev.cmd_base = last_cmd
    return base


def store_events(db: Session, controller_id: str, body: DeviceReport, now) -> int | None:
    """Save the controller's event log entries (firmware 0.3.6+); returns the newest number now stored, which
    goes back in the reply so the controller stops sending them."""
    if not body.events:
        return None
    nums = [e.n for e in body.events]
    have = set(db.scalars(select(DeviceEvent.n).where(DeviceEvent.controller_id == controller_id, DeviceEvent.n.in_(nums))))
    for e in body.events:
        if e.n in have:
            continue  # sent again: the reply that confirmed it was lost
        if e.t:
            ts, known = datetime.fromtimestamp(e.t, timezone.utc), True
        elif e.ago_s is not None:
            ts, known = now - timedelta(seconds=max(0, e.ago_s)), True
        else:
            ts, known = now, False  # before a restart, and the controller had no clock then
        if ts > now + timedelta(minutes=5):
            ts, known = now, False  # the controller's clock was wrong
        db.add(DeviceEvent(controller_id=controller_id, n=e.n, text=e.text[:200], ts=ts, time_known=known, received_at=now))
        have.add(e.n)
    return max(nums)


_REJECTED: dict[str, float] = {}   # controller -> when it last tried to report with a wrong key


def key_rejected_recently(controller_id: str, within_s: float = 300.0) -> bool:
    t = _REJECTED.get(controller_id.upper())
    return t is not None and time.monotonic() - t < within_s


def process_report(db: Session, device_id: str, device_key: str, body: DeviceReport) -> dict | None:
    """Store one status report (from HTTP or MQTT) and return the reply; None = unknown device or wrong key."""
    controller_id = device_id.strip().upper()
    dev = db.scalars(select(Device).where(Device.device_id == controller_id, Device.kind == "motor")).first()
    if dev is None:
        return None
    key = device_key.strip()
    if verify_secret(key, dev.key_hash):
        _REJECTED.pop(controller_id, None)
        if dev.prev_key_hash:
            dev.prev_key_hash = None        # the new key has arrived: the old one is retired
    elif dev.prev_key_hash and verify_secret(key, dev.prev_key_hash):
        _REJECTED.pop(controller_id, None)  # still on the old key: accepted until the new one reaches it
    else:
        _REJECTED[controller_id] = time.monotonic()   # so the technician's page can say "wrong key" instead of just "offline"
        return None

    now = utcnow()
    prev = dev.status or {}

    # 0. Command numbers: move past what the controller remembers from an earlier database
    old_base = renumber_if_behind(db, dev, body.last_cmd)
    renumbered = old_base is not None
    ack_base = old_base if renumbered else (dev.cmd_base or 0)   # acks answer commands sent before any change
    base = dev.cmd_base or 0
    last_cmd = None if body.last_cmd is None else body.last_cmd - base   # in this server's own IDs

    # 1. Results of commands sent earlier
    for ack in body.acks:
        cmd = db.get(Command, ack.id - ack_base)
        if cmd and cmd.controller_id == controller_id and cmd.status == "sent":
            if renumbered and ack.result.startswith("OK already done"):
                cmd.status, cmd.result = "pending", ""   # skipped because of the old numbers: send it again
                continue
            cmd.status = "done" if ack.ok else "failed"
            cmd.result = ack.result[:200]
            cmd.done_at = now
            cmd.text = mask_command(cmd.text)   # a password isn't kept once the controller has it

    # 2. Motor ON/OFF change -> history
    if prev.get("motor", {}).get("on") != body.motor.on:
        db.add(MotorEvent(
            controller_id=controller_id, motor_on=body.motor.on,
            mode=body.motor.mode, reason=body.motor.reason, ts=now,
        ))

    # 3. Sensor readings: store only new LoRa packets (seq changed)
    # A sensor now measures every 1.5 s and reports each change, so a reading is only kept when the level moved,
    # the flags changed, or a minute has passed (the history stays detailed without growing by thousands a day).
    last_seq = dict(prev.get("last_seq", {}))  # copy: never change the stored JSON in place
    last_kept = dict(prev.get("last_kept", {}))
    for s in body.sensors:
        sid = s.id.upper()
        if last_seq.get(sid) != s.seq:
            level = float(s.level) if s.level is not None else -1.0
            before = last_kept.get(sid)
            if (before is None or abs(level - before[0]) >= KEEP_DELTA_PCT or s.flags != before[1]
                    or now.timestamp() - before[2] >= KEEP_EVERY_S):
                db.add(Reading(
                    controller_id=controller_id, sensor_id=sid, tank_type=s.type, level=s.level,
                    distance_mm=s.distance_mm, flags=s.flags, rssi=s.rssi, ts=now,
                ))
                last_kept[sid] = [level, s.flags, now.timestamp()]
            last_seq[sid] = s.seq
        # A sensor the technician added on the controller by USB but not in the web app yet
        sensor = db.scalars(select(Device).where(Device.device_id == sid)).first()
        if sensor is None:
            db.add(Device(
                device_id=sid, kind="sensor", tank_type=s.type, motor_ctrl_id=controller_id,
                network_id=dev.network_id, owner_id=dev.owner_id, technician_id=dev.technician_id,
                settings={}, status={}, last_seen=now,
            ))
        elif s.online if s.online is not None else 0 <= s.age_s < 660:  # older firmware: 11 min like 0.2.2
            sensor.last_seen = now

    # 4. Save latest status for dashboards
    dev.status = {
        "motor": body.motor.model_dump(),
        "thresholds": body.thresholds,
        "sensors": [s.model_dump() for s in body.sensors],
        "uptime": body.uptime,
        "wifi_rssi": body.wifi_rssi,
        "last_seq": last_seq,
        "last_kept": last_kept,
    }
    if body.wifi_ssid is not None:
        dev.status["wifi_ssid"] = body.wifi_ssid
        dev.status["wifi_spare"] = body.wifi_spare or ""
    if body.ota is not None:
        dev.status["ota"] = body.ota.model_dump()
    # 3b. Energy and flow meters (firmware 0.3.14+): latest values for the dashboards, one row a minute for the history
    if body.meter is not None:
        dev.status["meter"] = body.meter.model_dump()
    if body.flow is not None:
        dev.status["flow"] = body.flow.model_dump()
    if (body.meter is not None and body.meter.ok) or body.flow is not None:
        kept = prev.get("meter_kept") or 0
        motor_changed = prev.get("motor", {}).get("on") != body.motor.on
        if motor_changed or now.timestamp() - kept >= METER_EVERY_S:
            m = body.meter if body.meter is not None and body.meter.ok else None
            db.add(MeterSample(controller_id=controller_id, ts=now, volts=m.v if m else None, amps=m.a if m else None,
                               watts=m.w if m else None, kwh=m.kwh if m else None,
                               lpm=body.flow.lpm if body.flow else None, litres=body.flow.litres if body.flow else None))
            kept = now.timestamp()
        dev.status["meter_kept"] = kept
    if body.fw:
        dev.fw_version = body.fw
        from .firmware import ota_progress
        ota_progress(db, controller_id, body.fw, body.uptime, last_cmd, body.ota)   # steps of an update over Wi-Fi
    dev.last_seen = now
    events_ok = store_events(db, controller_id, body, now)
    from ..alerts import check_report
    check_report(db, dev)   # raise / clear alerts (notifications go out after this commits)
    if replies_held(controller_id):    # rollback test running: store the report, but don't answer it
        db.commit()
        return {"silent": True}

    # 5. Hand over waiting commands, oldest first
    if last_cmd is not None:
        retry_lost(db, controller_id, last_cmd)
    commands = take_pending(db, controller_id)
    db.commit()
    reply = {"commands": commands,
             "interval_s": LIVE_INTERVAL_S if is_watched(controller_id) else REPORT_INTERVAL_S}
    if events_ok is not None:
        reply["events_ok"] = events_ok
    return reply
