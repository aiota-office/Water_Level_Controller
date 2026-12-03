"""Numbers and checks built on what the controller already reports: water filled, electricity, the summary email,
leak and service checks. Estimates only: no extra hardware (no flow meter, no current sensor).

Water filled: while the motor runs, the overhead tank rises; rise in % x the tank's size (litres) = litres pumped in.
Electricity: motor power (HP x 0.746 kW, full load) x hours run x the tariff. Both are shown as estimates."""
from __future__ import annotations

import bisect
import logging
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Alert, Device, MeterSample, MotorEvent, Reading, User, utcnow

log = logging.getLogger("wlc.insights")

IST = timedelta(hours=5, minutes=30)
KW_PER_HP = 0.746
DEFAULT_SERVICE_MONTHS = 6
DEFAULT_SERVICE_HOURS = 500
LEAK_DROP_PCT = 6.0                 # the overhead tank fell this much overnight with the motor off
LEAK_WINDOW = (1, 5)                # local hours (IST): when almost nobody uses water
SUMMARY_HOUR = 20                   # local hour the summary email goes out


def ist(dt: datetime) -> datetime:
    return dt.astimezone(timezone.utc) + IST


def ist_day_start(now: datetime) -> datetime:
    """Midnight today in India, as a UTC time."""
    local = ist(now)
    return local.replace(hour=0, minute=0, second=0, microsecond=0) - IST


def ist_month_start(now: datetime) -> datetime:
    local = ist(now)
    return local.replace(day=1, hour=0, minute=0, second=0, microsecond=0) - IST


def aware(dt: datetime | None) -> datetime | None:
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def num(v) -> float | None:
    try:
        f = float(v)
        return f if f > 0 else None
    except (TypeError, ValueError):
        return None


# ---------- what the technician told us about the site ----------

def site_settings(dev: Device) -> dict:
    s = dev.settings or {}
    return {
        "motor_hp": num(s.get("motor_hp")), "tariff": num(s.get("tariff")),
        "service_months": num(s.get("service_months")) or DEFAULT_SERVICE_MONTHS,
        "service_hours": num(s.get("service_hours")) or DEFAULT_SERVICE_HOURS,
        "last_service_at": s.get("last_service_at"),
        "away_until": s.get("away_until") if _future(s.get("away_until")) else None,
        "lat": _coord(s.get("lat")), "lon": _coord(s.get("lon")),
    }


def _future(iso) -> bool:
    try:
        return bool(iso) and aware(datetime.fromisoformat(iso)) > utcnow()
    except ValueError:
        return False


def _coord(v) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


def overhead_tanks(db: Session, controller_id: str) -> list[Device]:
    return db.scalars(select(Device).where(Device.kind == "sensor", Device.motor_ctrl_id == controller_id,
                                           Device.tank_type == "O").order_by(Device.id)).all()


def capacities(db: Session, controller_id: str) -> dict[str, float]:
    """Tank size in litres for each overhead tank the technician entered."""
    return {t.device_id: c for t in overhead_tanks(db, controller_id) if (c := num((t.settings or {}).get("capacity_l")))}


# ---------- water filled and electricity ----------

def _runs(events: list[MotorEvent], since: datetime, now: datetime) -> list[tuple[datetime, datetime]]:
    """The motor's ON periods that overlap [since, now]."""
    runs, on_at = [], None
    for e in events:
        ts = aware(e.ts)
        if e.motor_on and on_at is None:
            on_at = ts
        elif not e.motor_on and on_at is not None:
            if ts > since:
                runs.append((on_at, ts))
            on_at = None
    if on_at is not None:
        runs.append((on_at, now))
    return [(a, b) for a, b in runs if b > since]


def litres_filled(runs, readings: list[Reading], capacity_l: float | None, since: datetime) -> tuple[float, float | None]:
    """(% points the overhead tank rose while the motor ran, litres). Runs that started before `since` count only
    for the part after it is not split: they count when they ended inside the period."""
    times = [aware(r.ts) for r in readings]
    pct = 0.0
    for a, b in runs:
        if b <= since:
            continue
        i = bisect.bisect_right(times, a) - 1                    # last reading at or before the start
        start = readings[i].level if i >= 0 and (a - times[i]) < timedelta(minutes=30) else None
        j = bisect.bisect_left(times, b)                          # first reading at or after the end
        end = readings[j].level if j < len(times) and (times[j] - b) < timedelta(minutes=30) else (readings[-1].level if j >= len(times) and readings else None)
        if start is None and i + 1 < len(times) and times[i + 1] <= b:
            start = readings[i + 1].level                         # no reading just before it: take the first one inside the run
        if start is not None and end is not None and end > start:
            pct += end - start
    return round(pct, 1), (round(pct / 100 * capacity_l) if capacity_l else None)


def _rise(values: list[float]) -> float | None:
    """How much a running total went up, ignoring drops (the meter started again from 0 after a power cut)."""
    vals = [v for v in values if v is not None]
    if len(vals) < 2:
        return None
    return sum(b - a for a, b in zip(vals, vals[1:]) if b > a)


def measured(db: Session, dev: Device, since: datetime) -> dict:
    """Units of electricity and litres from the energy / flow meter since `since` (None when there is no meter data)."""
    rows = db.execute(select(MeterSample.kwh, MeterSample.litres).where(
        MeterSample.controller_id == dev.device_id, MeterSample.ts >= since).order_by(MeterSample.ts)).all()
    if not rows:
        return {"units": None, "litres": None}
    units, litres = _rise([r[0] for r in rows]), _rise([r[1] for r in rows])
    return {"units": round(units, 2) if units is not None else None, "litres": round(litres) if litres is not None else None}


def usage(db: Session, dev: Device, now: datetime | None = None) -> dict:
    """Motor hours, starts, litres filled and electricity for today, the last 7 days and this month."""
    from .routers.stats import _motor_minutes
    now = now or utcnow()
    s = site_settings(dev)
    month = ist_month_start(now)
    day = ist_day_start(now)
    week = now - timedelta(days=7)
    first = min(month, week)
    events = db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= first - timedelta(days=1))
                        .order_by(MotorEvent.ts)).all()
    caps = capacities(db, dev.device_id)
    tank = next(iter(caps), None) or next((t.device_id for t in overhead_tanks(db, dev.device_id)), None)
    readings = db.scalars(select(Reading).where(Reading.controller_id == dev.device_id, Reading.sensor_id == tank, Reading.ts >= first - timedelta(hours=2))
                          .order_by(Reading.ts)).all() if tank else []
    kw = round(s["motor_hp"] * KW_PER_HP, 3) if s["motor_hp"] else None
    out = {}
    for name, since in (("today", day), ("week", week), ("month", month)):
        minutes, starts = _motor_minutes(events, since, now)
        pct, litres = litres_filled(_runs(events, since, now), readings, caps.get(tank), since)
        units = round(kw * minutes / 60, 2) if kw else None
        m = measured(db, dev, since)
        if m["units"] is not None:
            units = m["units"]                   # the energy meter's own figure beats the estimate
        if m["litres"] is not None:
            litres = m["litres"]                 # and the flow meter's
        out[name] = {"minutes": minutes, "starts": starts, "rise_pct": pct, "litres": litres, "units": units,
                     "cost": round(units * s["tariff"], 2) if units is not None and s["tariff"] else None,
                     "measured": {"units": m["units"] is not None, "litres": m["litres"] is not None}}
    return {"periods": out, "motor_hp": s["motor_hp"], "kw": kw, "tariff": s["tariff"], "capacity_l": caps.get(tank), "tank": tank}


# ---------- service reminders ----------

def service_state(db: Session, dev: Device, now: datetime | None = None) -> dict:
    from .routers.stats import _motor_minutes
    now = now or utcnow()
    s = site_settings(dev)
    last = None
    if s["last_service_at"]:
        try:
            last = aware(datetime.fromisoformat(s["last_service_at"]))
        except ValueError:
            last = None
    base = last or aware(dev.installed_at) or aware(dev.created_at) or now
    events = db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= base - timedelta(days=1))
                        .order_by(MotorEvent.ts)).all()
    minutes, _ = _motor_minutes(events, base, now)
    hours = round(minutes / 60, 1)
    months_since = (now - base).days / 30.4
    why = ""
    if months_since >= s["service_months"]:
        why = f"It's been {months_since:.0f} months since the last service."
    elif hours >= s["service_hours"]:
        why = f"The motor has run {hours:.0f} hours since the last service."
    return {"due": bool(why), "why": why, "last": base.isoformat(), "hours_since": hours, "months_since": round(months_since, 1),
            "every_months": s["service_months"], "every_hours": s["service_hours"], "serviced": bool(last)}


def check_service(db: Session) -> int:
    """Raise "service due" for owners (email) and tell the technician; clear it once serviced."""
    from . import alerts
    raised = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))):
        state = service_state(db, dev)
        active = db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.kind == "service_due",
                                                Alert.cleared_at.is_(None))).first()
        if state["due"] and active is None:
            alerts._raise(db, dev, "service_due", "", f"Your pump is due for a service. {state['why']} Ask your technician to visit.")
            tech = db.get(User, dev.technician_id) if dev.technician_id else None
            if tech is not None and tech.email:
                alerts.deliver(tech.email, tech.phone or "", "Service due: " + dev.device_id,
                               f"{dev.device_id} ({dev.location or 'no location'}) is due for a service. {state['why']}", name=tech.name)
            raised += 1
        elif not state["due"] and active is not None:
            active.cleared_at = utcnow()
    db.commit()
    return raised


# ---------- possible leak ----------

def check_leaks(db: Session, now: datetime | None = None) -> int:
    """After the quiet hours (1 to 5 am), if the overhead tank fell by a good amount with the motor off, raise
    "possible leak" once for that night. Clears itself after 12 hours."""
    from . import alerts
    now = now or utcnow()
    local = ist(now)
    for a in db.scalars(select(Alert).where(Alert.kind == "possible_leak", Alert.cleared_at.is_(None))):
        if now - aware(a.started_at) > timedelta(hours=12):
            a.cleared_at = now
    if local.hour < LEAK_WINDOW[1] or local.hour >= 12:
        db.commit()
        return 0           # look once the night is over, in the morning
    start = local.replace(hour=LEAK_WINDOW[0], minute=0, second=0, microsecond=0) - IST
    end = local.replace(hour=LEAK_WINDOW[1], minute=0, second=0, microsecond=0) - IST
    raised = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))):
        if db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.kind == "possible_leak",
                                          Alert.started_at >= now - timedelta(hours=20))).first():
            continue
        if db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= start - timedelta(minutes=45),
                                               MotorEvent.ts <= end)).first():
            continue       # the motor ran (or stopped) around then: the level moved for a normal reason
        for tank in overhead_tanks(db, dev.device_id):
            rows = db.scalars(select(Reading).where(Reading.controller_id == dev.device_id, Reading.sensor_id == tank.device_id,
                                                    Reading.ts >= start, Reading.ts <= end).order_by(Reading.ts)).all()
            rows = [r for r in rows if r.level >= 0 and not (r.flags & 1)]
            if len(rows) < 6 or (aware(rows[-1].ts) - aware(rows[0].ts)) < timedelta(hours=2.5):
                continue
            first, last = rows[0].level, rows[-1].level
            rose = any(b.level - a.level > 2 for a, b in zip(rows, rows[1:]))   # filled from elsewhere: not a clean fall
            if first - last >= LEAK_DROP_PCT and first >= 20 and not rose:
                cap = num((tank.settings or {}).get("capacity_l"))
                lit = f" (about {round((first - last) / 100 * cap)} litres)" if cap else ""
                alerts._raise(db, dev, "possible_leak", tank.device_id,
                              f"The overhead tank fell from {first:.0f}% to {last:.0f}%{lit} between 1 am and 5 am with the motor off. "
                              "Check for a leaking pipe, an open tap or a faulty float valve.")
                raised += 1
                break
    db.commit()
    return raised


# ---------- away mode ----------

def resume_away(db: Session) -> int:
    """Holiday over: put the owner's schedules back on the controller."""
    from .routers.devices import _sync_schedules
    n = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))):
        s = dev.settings or {}
        if s.get("away_resume") and not _future(s.get("away_until")):
            dev.settings = {k: v for k, v in s.items() if k not in ("away_resume", "away_until")}
            owner = db.get(User, dev.owner_id)
            if owner is not None:
                _sync_schedules(db, dev, owner)
            n += 1
    db.commit()
    return n


# ---------- summary email ----------

def money(v) -> str:
    return f"Rs {v:,.0f}" if v is not None else ""


def hm(minutes: float) -> str:
    m = int(round(minutes))
    return f"{m // 60} h {m % 60} min" if m >= 60 else f"{m} min"


def build_summary(db: Session, owner: User, weekly: bool, now: datetime | None = None) -> tuple[str, str]:
    now = now or utcnow()
    devices = db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id == owner.id).order_by(Device.id)).all()
    since = now - timedelta(days=7 if weekly else 1)
    span = "this week" if weekly else "today"
    subject = f"JALOTA: your {'weekly' if weekly else 'daily'} summary"
    lines = [f"Hello {owner.name or ''},".replace(" ,", ","), "", f"Here is how your water system did {span}.", ""]
    for dev in devices:
        u = usage(db, dev, now)
        p = u["periods"]["week" if weekly else "today"]
        lines.append(f"{dev.location or dev.device_id} ({dev.device_id})")
        lines.append(f"  Motor ran {hm(p['minutes'])}, {p['starts']} start{'s' if p['starts'] != 1 else ''}")
        if p["litres"] is not None:
            lines.append(f"  Water filled: about {p['litres']:,} litres")
        elif p["rise_pct"]:
            lines.append(f"  Overhead tank rose {p['rise_pct']:.0f}% while the motor ran (ask your technician to enter the tank size to see litres)")
        if p["units"] is not None:
            lines.append(f"  Electricity: about {p['units']} units" + (f" ({money(p['cost'])})" if p["cost"] is not None else ""))
        issues = db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.started_at >= since,
                                                Alert.level == "critical").order_by(Alert.started_at)).all()
        lines.append(f"  Problems: {len(issues)}" + ("" if not issues else " - " + "; ".join(a.text[:70] for a in issues[:3])))
        last = db.scalars(select(Reading).where(Reading.controller_id == dev.device_id, Reading.tank_type == "O")
                          .order_by(Reading.ts.desc())).first()
        if last is not None and last.level >= 0:
            lines.append(f"  Overhead tank now: {last.level:.0f}%")
        lines.append("")
    if not devices:
        lines.append("No controller is linked to your account yet.")
    lines += ["Litres and electricity are estimates.", "You can switch this email off or change it on your Profile page."]
    return subject, "\n".join(lines)


def summary_due(owner: User, now: datetime) -> bool:
    if owner.summary not in ("daily", "weekly") or not owner.is_active or owner.parent_id:
        return False
    local = ist(now)
    if local.hour < SUMMARY_HOUR:
        return False
    if owner.summary == "weekly" and local.weekday() != 6:   # Sunday evening
        return False
    last = aware(owner.last_summary_at)
    return last is None or ist(last).date() < local.date()


def send_summaries(db: Session, now: datetime | None = None) -> int:
    from . import alerts
    now = now or utcnow()
    if not alerts.email_ready():
        return 0
    sent = 0
    for owner in db.scalars(select(User).where(User.role == "owner", User.summary.isnot(None))):
        if not summary_due(owner, now):
            continue
        subject, body = build_summary(db, owner, owner.summary == "weekly", now)
        res = alerts._send_email(owner.email, subject, body)
        owner.last_summary_at = now      # once a day even if sending failed: no hourly retries
        log.info("Summary email to owner %s: %s", owner.id, res)
        sent += 1 if res == "sent" else 0
        db.commit()
    return sent


# ---------- where is each site (for the map) ----------

_COORD = re.compile(r"\(\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*\)")


def coords_for(dev: Device, owner: User | None) -> tuple[float, float] | None:
    s = site_settings(dev)
    if s["lat"] is not None and s["lon"] is not None:
        return s["lat"], s["lon"]
    for text in (owner.address if owner else "", dev.location or ""):
        m = _COORD.search(text or "")
        if m:
            lat, lon = float(m.group(1)), float(m.group(2))
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                return lat, lon
    return None
