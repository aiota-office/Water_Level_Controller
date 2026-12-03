"""Alerts: notice when something needs the owner's attention and tell them.

Rules run on every controller report (see device_api.process_report), plus a checker every minute for
controllers that went silent. Each alert is raised once when it starts and cleared when it ends. When it is
raised, the owner gets it automatically - nothing to set up on their side - by every channel in ALERT_CHANNELS:

    email      to the email in the owner's account   (SMTP settings in .env, same as "Forgot password")
    sms        to the phone in the owner's account   (SMS_PROVIDER: fast2sms for India, or twilio)
    whatsapp   to the same phone, optional           (Twilio WhatsApp)

Sending happens on a background thread, so a slow mail server never holds up a controller report.
"""
from __future__ import annotations

import logging
import queue
import smtplib
import threading
import time
from datetime import datetime, timedelta
from email.message import EmailMessage
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .db import SessionLocal
from .models import Alert, Device, User, utcnow

log = logging.getLogger("wlc.alerts")

# kind -> (level, short title, what it means for the settings page)
KINDS: dict[str, tuple[str, str, str]] = {
    "motor_fault":        ("critical", "Motor stopped with a fault", "The motor stopped by itself (for example it ran too long). It retries after 30 minutes."),
    "no_rise":            ("critical", "Water not rising", "The motor ran but the overhead tank didn't fill: pump running dry, no water at the source, or a blocked pipe."),
    "overflow":           ("critical", "Tank overflowing", "The overhead tank sensor reports overflow."),
    "overhead_low":       ("warning", "Overhead tank almost empty", "The overhead tank is at 10% or below."),
    "ground_low":         ("warning", "Ground tank low", "The ground tank is at or below its minimum, so the pump is protected and won't run."),
    "sensor_offline":     ("warning", "Sensor not reporting", "A tank sensor stopped sending readings (power, battery or radio)."),
    "battery_low":        ("warning", "Sensor battery low", "A sensor's battery is at about 20% or below."),
    "possible_leak":      ("warning", "Possible leak", "The overhead tank fell a lot overnight while the motor was off."),
    "voltage_bad":        ("warning", "Mains voltage out of range", "The energy meter measured a mains voltage outside the safe range, so the controller keeps the motor off until it is normal again."),
    "pump_slow":          ("warning", "Pump getting slow", "The pump fills the tank much slower than it used to: it may be wearing out or getting low voltage."),
    "service_due":        ("warning", "Service due", "The pump is due for its regular service (months or motor hours since the last one)."),
    "controller_offline": ("warning", "Controller offline", f"The controller hasn't reported for {config.OFFLINE_ALERT_MINUTES} minutes (power cut or Wi-Fi down). The motor still works on its own."),
}
NOTIFY_CLEAR = {"controller_offline"}          # also say when these are over
RENOTIFY_AFTER = timedelta(minutes=30)         # the same alert flapping on and off: tell again at most this often
BATTERY_LOW_MV, BATTERY_OK_MV = 3480, 3600     # about 20 % / 33 % of one Li-ion cell
OVERHEAD_LOW_PCT, OVERHEAD_OK_PCT = 10.0, 15.0
GROUND_HYST_PCT = 5.0
# Level and battery alerts start (and end) only after looking that way for a minute: a sensor being moved, a wave
# or one bad echo shouldn't raise and clear an alert every few seconds. Faults and overflow stay immediate.
SETTLE = timedelta(seconds=60)
SETTLE_KINDS = {"overhead_low", "ground_low", "battery_low"}
PERIODIC_KINDS = {"possible_leak", "service_due", "pump_slow"}
_changing: dict[tuple[str, str, str], datetime] = {}   # (controller, kind, subject) -> first seen changing


def _settled(controller_id: str, key: tuple[str, str], now: datetime) -> bool:
    """True when this change (raise or clear) may happen now."""
    if key[0] not in SETTLE_KINDS:
        return True
    k = (controller_id, *key)
    first = _changing.setdefault(k, now)
    if now - first >= SETTLE:
        _changing.pop(k, None)
        return True
    return False


# ---------- what is wrong right now ----------

def _tank(t: str) -> str:
    return "Overhead" if t == "O" else "Ground" if t == "G" else "Other"


def conditions(status: dict, active: set[tuple[str, str]]) -> dict[tuple[str, str], str]:
    """(kind, subject) -> message, for everything wrong in one controller report. `active` gives hysteresis:
    an alert that is already on stays on until the value is clearly back to normal."""
    out: dict[tuple[str, str], str] = {}
    motor = status.get("motor") or {}
    th = status.get("thresholds") or {}
    fault = (motor.get("fault") or "").strip()
    if fault:
        kind = "no_rise" if ("not rising" in fault.lower() or "dry run" in fault.lower()) else "motor_fault"
        out[(kind, "")] = f"Motor stopped: {fault}"
    meter = status.get("meter") or {}
    if meter.get("volt_bad"):
        rng = f" ({th.get('vmin') or '-'} to {th.get('vmax') or '-'} V)" if th.get("vmin") or th.get("vmax") else ""
        volts = f"{meter['v']:.0f} V" if meter.get("v") is not None else "out of range"
        out[("voltage_bad", "")] = f"The mains voltage is {volts}, outside the safe range{rng}. The motor is kept off until it is normal again."
    gmin = th.get("gmin")
    for s in status.get("sensors") or []:
        sid, typ, level = str(s.get("id", "")), s.get("type"), s.get("level")
        if s.get("online") is False:
            out[("sensor_offline", sid)] = f"The {_tank(typ).lower()} tank sensor ({sid}) has stopped sending readings."
            continue
        if (s.get("flags") or 0) & 0x02:
            out[("overflow", sid)] = f"The {_tank(typ).lower()} tank is overflowing."
        mv = s.get("battery_mv")
        if mv and mv > 0 and (mv < BATTERY_LOW_MV or (("battery_low", sid) in active and mv < BATTERY_OK_MV)):
            out[("battery_low", sid)] = f"The {_tank(typ).lower()} tank sensor's battery is low ({mv / 1000:.2f} V). Charge or replace it soon."
        if level is None or level < 0:
            continue
        if typ == "O" and (level <= OVERHEAD_LOW_PCT or (("overhead_low", sid) in active and level < OVERHEAD_OK_PCT)):
            out[("overhead_low", sid)] = f"The overhead tank is almost empty ({level:.0f}%)."
        if typ == "G" and gmin is not None and (level <= gmin or (("ground_low", sid) in active and level <= gmin + GROUND_HYST_PCT)):
            out[("ground_low", sid)] = f"The ground tank is low ({level:.0f}%, minimum {gmin}%). The pump is protected and won't run."
    return out


def _active(db: Session, controller_id: str) -> dict[tuple[str, str], Alert]:
    rows = db.scalars(select(Alert).where(Alert.controller_id == controller_id, Alert.cleared_at.is_(None)))
    return {(a.kind, a.subject): a for a in rows}


def _raise(db: Session, dev: Device, kind: str, subject: str, text: str) -> Alert:
    now = utcnow()
    a = Alert(controller_id=dev.device_id, owner_id=dev.owner_id, kind=kind, subject=subject,
              level=KINDS[kind][0], text=text[:300], started_at=now, sent={})
    db.add(a)
    db.flush()
    # The same thing flapping (a level hovering at a limit): don't ring the phone every few minutes
    recent = db.scalars(select(Alert).where(
        Alert.controller_id == dev.device_id, Alert.kind == kind, Alert.subject == subject, Alert.id != a.id,
        Alert.started_at >= now - RENOTIFY_AFTER)).first()
    if recent is not None:
        a.sent = {"note": "not sent again (the same alert was sent less than 30 minutes ago)"}
    elif dev.owner_id:
        _notify_later(a.id, "raised")
    return a


def check_report(db: Session, dev: Device) -> None:
    """After a controller report: raise what started, clear what ended (the caller commits)."""
    if dev.kind != "motor":
        return
    active = _active(db, dev.device_id)
    now = utcnow()
    for key in [k for k in active if k[0] == "controller_offline"]:   # it reported, so it's back
        a = active.pop(key)
        a.cleared_at = now
        if dev.owner_id and a.sent:
            _notify_later(a.id, "cleared")
    want = conditions(dev.status or {}, set(active))
    changing = set()
    for key, text in want.items():
        if key not in active:
            changing.add(key)
            if _settled(dev.device_id, key, now):
                _raise(db, dev, key[0], key[1], text)
        elif active[key].text != text[:300]:
            active[key].text = text[:300]          # keep the latest numbers, no new notification
    for key, a in active.items():
        if key not in want and key[0] not in PERIODIC_KINDS:     # these are raised and cleared by the housekeeping checks
            changing.add(key)
            if _settled(dev.device_id, key, now):
                a.cleared_at = now
    for k in [k for k in _changing if k[0] == dev.device_id and k[1:] not in changing]:
        _changing.pop(k, None)                     # went back before the minute was up


def check_offline(db: Session) -> int:
    """Controllers that stopped reporting: raise "offline" once. Returns how many were raised."""
    from .routers.devices import as_aware
    limit = utcnow() - timedelta(minutes=config.OFFLINE_ALERT_MINUTES)
    old = utcnow() - timedelta(days=7)       # long gone (removed, never installed): don't start alerting now
    raised = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None),
                                               Device.last_seen.isnot(None))):
        seen = as_aware(dev.last_seen)
        if not (old < seen < limit):
            continue
        if ("controller_offline", "") in _active(db, dev.device_id):
            continue
        local = (seen + timedelta(hours=5, minutes=30)).strftime("%d %b %H:%M")
        _raise(db, dev, "controller_offline", "",
               f"Controller {dev.device_id} has been offline since {local} (IST). The motor still works on its own.")
        raised += 1
    db.commit()
    return raised


# ---------- sending ----------

def email_ready() -> bool:
    return bool(config.SMTP_HOST and config.SMTP_FROM)


def sms_ready() -> bool:
    if config.SMS_PROVIDER == "fast2sms":
        return bool(config.FAST2SMS_KEY)
    return bool(config.TWILIO_SID and config.TWILIO_TOKEN and config.TWILIO_SMS_FROM)


def whatsapp_ready() -> bool:
    return bool(config.TWILIO_SID and config.TWILIO_TOKEN and config.TWILIO_WHATSAPP_FROM)


def channels() -> list[str]:
    """The channels alerts go out on (ALERT_CHANNELS in .env), and whether each one is set up."""
    return [c for c in config.ALERT_CHANNELS if c in ("email", "sms", "whatsapp")]


def channel_status() -> dict[str, bool]:
    ready = {"email": email_ready(), "sms": sms_ready(), "whatsapp": whatsapp_ready()}
    return {c: ready[c] for c in channels()}


def phone_e164(phone: str) -> str:
    """"98765 43210" -> "+919876543210" (DEFAULT_COUNTRY_CODE); "" if it doesn't look like a phone number."""
    digits = "".join(c for c in phone if c.isdigit())
    if phone.strip().startswith("+"):
        return "+" + digits if 8 <= len(digits) <= 15 else ""
    if phone.strip().startswith("00"):
        return "+" + digits[2:] if 8 <= len(digits) - 2 <= 15 else ""
    digits = digits.lstrip("0")
    if len(digits) == 10:
        return config.DEFAULT_COUNTRY_CODE + digits
    return "+" + digits if 11 <= len(digits) <= 15 else ""


def _send_email(to: str, subject: str, body: str) -> str:
    if not email_ready():
        return "not set up (SMTP in .env)"
    if not to:
        return "no email address"
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = subject, config.SMTP_FROM, to
    msg.set_content(body)
    try:
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=20) as smtp:
            smtp.starttls()
            if config.SMTP_USER:
                smtp.login(config.SMTP_USER, config.SMTP_PASSWORD)
            smtp.send_message(msg)
        return "sent"
    except Exception as e:  # noqa: BLE001
        return f"failed: {str(e)[:120]}"


def _twilio(src: str, dst: str, body: str) -> str:
    try:
        r = httpx.post(f"https://api.twilio.com/2010-04-01/Accounts/{config.TWILIO_SID}/Messages.json",
                       data={"From": src, "To": dst, "Body": body[:1500]},
                       auth=(config.TWILIO_SID, config.TWILIO_TOKEN), timeout=20)
        if r.status_code < 300:
            return "sent"
        try:
            detail = r.json().get("message", r.text)
        except ValueError:
            detail = r.text
        return f"failed: {str(detail)[:160]}"
    except httpx.HTTPError as e:
        return f"failed: {str(e)[:120]}"


def _fast2sms(number: str, body: str) -> str:
    """Fast2SMS (India), Quick SMS route: no DLT template needed. Indian numbers only."""
    if not number.startswith("+91"):
        return "failed: Fast2SMS sends to Indian (+91) numbers only"
    try:
        r = httpx.post("https://www.fast2sms.com/dev/bulkV2", headers={"authorization": config.FAST2SMS_KEY},
                       json={"route": "q", "message": body[:450], "language": "english", "flash": 0,
                             "numbers": number[3:]}, timeout=20)
        try:
            j = r.json()
        except ValueError:
            j = {}
        if r.status_code < 300 and j.get("return") is True:
            return "sent"
        detail = j.get("message") or r.text
        return f"failed: {str(detail if not isinstance(detail, list) else '; '.join(map(str, detail)))[:160]}"
    except httpx.HTTPError as e:
        return f"failed: {str(e)[:120]}"


def _send_sms(phone: str, body: str) -> str:
    if not sms_ready():
        return "not set up (SMS in .env)"
    number = phone_e164(phone or "")
    if not number:
        return "no phone number in the owner's account"
    if config.SMS_PROVIDER == "fast2sms":
        return _fast2sms(number, body)
    return _twilio(config.TWILIO_SMS_FROM, number, body)


def _send_whatsapp(phone: str, body: str) -> str:
    if not whatsapp_ready():
        return "not set up (Twilio WhatsApp in .env)"
    number = phone_e164(phone or "")
    if not number:
        return "no phone number in the owner's account"
    return _twilio("whatsapp:" + config.TWILIO_WHATSAPP_FROM.removeprefix("whatsapp:"), "whatsapp:" + number, body)


def deliver(email: str, phone: str, title: str, body: str, name: str = "") -> dict[str, str]:
    """Send one alert by every channel in ALERT_CHANNELS. Returns channel -> result."""
    out: dict[str, str] = {}
    for ch in channels():
        if ch == "email":
            out[ch] = _send_email(email, f"JALOTA: {title}",
                                  f"Hello {name or ''},\n\n{body}\n\nOpen the app: {config.APP_URL}\n")
        elif ch == "sms":
            out[ch] = _send_sms(phone, f"JALOTA: {title}. {body}")
        else:
            out[ch] = _send_whatsapp(phone, f"*{title}*\n{body}")
    return out


# ---------- background sender + offline checker ----------

_jobs: "queue.Queue[tuple[int, str]]" = queue.Queue()
_threads: list[threading.Thread] = []
_stop = threading.Event()
SYNC_FOR_TESTS = False   # tests: send at once instead of on the background thread


def _notify_later(alert_id: int, what: str) -> None:
    if SYNC_FOR_TESTS:
        _pending_sync.append((alert_id, what))
        return
    _jobs.put((alert_id, what))


_pending_sync: list[tuple[int, str]] = []


def flush_sync() -> None:
    """Tests: send what was queued (after the report's transaction committed)."""
    while _pending_sync:
        _send_alert(*_pending_sync.pop(0))


def _send_alert(alert_id: int, what: str) -> None:
    with SessionLocal() as db:
        a = None
        for _ in range(10):                 # queued inside a report: wait for its transaction to commit
            a = db.get(Alert, alert_id)
            if a is not None or SYNC_FOR_TESTS:
                break
            time.sleep(0.5)
            db.expire_all()
        if a is None or a.owner_id is None:
            return
        user = db.get(User, a.owner_id)
        if user is None or not user.is_active:
            return
        title = KINDS.get(a.kind, ("", a.kind, ""))[1]
        if what == "cleared":
            title, body = f"{title}: over", f"Controller {a.controller_id} is reporting again."
        else:
            body = a.text
        res = deliver(user.email, user.phone or "", title, body, name=user.name)
        a = db.get(Alert, alert_id)
        if a is not None:
            a.sent = {**(a.sent or {}), **({f"{k} (cleared)": v for k, v in res.items()} if what == "cleared" else res)}
            db.commit()


def _sender() -> None:
    while not _stop.is_set():
        try:
            job = _jobs.get(timeout=1)
        except queue.Empty:
            continue
        try:
            _send_alert(*job)
        except Exception:  # noqa: BLE001
            log.exception("Alerts: sending failed")


def _offline_loop() -> None:
    # Give controllers time to report after the web app (re)starts, so a restart doesn't look like an outage
    if _stop.wait(180):
        return
    while True:
        try:
            with SessionLocal() as db:
                check_offline(db)
        except Exception:  # noqa: BLE001
            log.exception("Alerts: offline check failed")
        if _stop.wait(60):
            return


def _housekeeping_loop() -> None:
    """Every 10 minutes: leak check (mornings), service reminders, holiday over, summary emails, pump health, smart fill."""
    from . import insights, smart
    if _stop.wait(240):
        return
    while True:
        for name, fn in (("leaks", insights.check_leaks), ("service", insights.check_service),
                         ("away", insights.resume_away), ("summaries", insights.send_summaries),
                         ("pump health", smart.check_pump_health), ("smart fill", smart.smart_fill_tick)):
            try:
                with SessionLocal() as db:
                    fn(db)
            except Exception:  # noqa: BLE001
                log.exception("Housekeeping: %s failed", name)
        if _stop.wait(600):
            return


def start() -> None:
    _stop.clear()
    if _threads:
        return
    for fn, name in ((_sender, "alerts-send"), (_offline_loop, "alerts-offline"), (_housekeeping_loop, "housekeeping")):
        t = threading.Thread(target=fn, name=name, daemon=True)
        t.start()
        _threads.append(t)


def stop() -> None:
    _stop.set()
    _threads.clear()
