"""Predictions built on what the controllers already send (no extra hardware):

* Tank forecast: how fast this home uses water at each hour of the day (learned from the last two weeks with the
  motor off), so the app can say "the motor will start by itself around 7:40 pm" or "the tank runs out around 9 pm".
* Pump health: how fast the pump fills the overhead tank now, compared with when it was new or last serviced.
  A pump that fills slower and slower is wearing out (impeller, foot valve, clogged strainer) or getting low voltage.
* Smart fill (the owner turns it on): fill the tank before the busiest hour of the day if it would run low during it.

All of these are estimates and say how sure they are."""
from __future__ import annotations

import bisect
import logging
import statistics
import time
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .insights import _future, _runs, aware, capacities, ist, num, overhead_tanks
from .models import Alert, Device, MotorEvent, Reading, User, utcnow

log = logging.getLogger("wlc.smart")

HISTORY_DAYS = 14            # the use pattern is learned from this many days
STEP_MIN = 10                # the forecast steps forward this many minutes at a time
HORIZON_H = 30               # and looks this far ahead
GAP_MIN = 45                 # two readings further apart than this say nothing about the use in between
SETTLE_MIN = 10              # after the motor stops the level settles for a few minutes: not "use"
OTHER_FILL_PCT = 1.5         # the level rose this much with the motor off: filled from elsewhere (municipal line)
EMPTY_PCT = 5.0

PUMP_DAYS = 90               # pump health looks at the runs of this many days
PUMP_MIN_RUN_MIN = 4         # shorter runs are too noisy to measure
PUMP_GOOD, PUMP_WATCH = 85, 70
SMART_FILL_LEAD_MIN = (5, 45)  # smart fill starts between 45 and 5 minutes before the busiest hour

_cache: dict[tuple[str, str], tuple[float, dict]] = {}


def _cached(key: tuple[str, str], ttl_s: float, make):
    hit = _cache.get(key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    value = make()
    _cache[key] = (time.monotonic() + ttl_s, value)
    return value


def clear_cache() -> None:
    _cache.clear()


# ---------- shared pieces ----------

def _main_tank(db: Session, dev: Device) -> Device | None:
    """The overhead tank the motor fills (the one with a size entered, else the first)."""
    tanks = overhead_tanks(db, dev.device_id)
    caps = capacities(db, dev.device_id)
    return next((t for t in tanks if t.device_id in caps), None) or (tanks[0] if tanks else None)


def _levels(db: Session, dev: Device, sensor_id: str, since: datetime) -> list[tuple[datetime, float]]:
    """(time, level %) of the good readings of one tank since `since`, oldest first."""
    rows = db.execute(select(Reading.ts, Reading.level, Reading.flags).where(
        Reading.controller_id == dev.device_id, Reading.sensor_id == sensor_id, Reading.ts >= since).order_by(Reading.ts)).all()
    return [(aware(ts), float(level)) for ts, level, flags in rows if level is not None and level >= 0 and not (flags or 0) & 1]


def _events(db: Session, dev: Device, since: datetime) -> list[MotorEvent]:
    return db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id,
                                               MotorEvent.ts >= since - timedelta(days=1)).order_by(MotorEvent.ts)).all()


def _thresholds(dev: Device) -> dict:
    th = (dev.status or {}).get("thresholds") or {}
    s = dev.settings or {}
    pick = lambda k, d: num(th.get(k)) or num(s.get(k)) or d  # noqa: E731
    return {"low": pick("low", 30.0), "high": pick("high", 95.0), "gmin": pick("gmin", 20.0)}


def _sensor_now(dev: Device, sensor_id: str | None, kind: str) -> dict | None:
    for s in (dev.status or {}).get("sensors") or []:
        if (sensor_id and str(s.get("id", "")).upper() == sensor_id) or (not sensor_id and s.get("type") == kind):
            return s
    return None


def _good_level(s: dict | None) -> float | None:
    if not s or s.get("level") is None:
        return None
    level = float(s["level"])
    return level if level >= 0 and not int(s.get("flags") or 0) & 1 else None


# ---------- how this home uses water, hour by hour ----------

def use_profile(levels: list[tuple[datetime, float]], runs: list[tuple[datetime, datetime]]) -> dict:
    """% of the tank used per hour, for each hour of the day (India time), from the stretches with the motor off."""
    drop = [0.0] * 24
    hours = [0.0] * 24
    starts = [a for a, _ in runs]
    for (t1, l1), (t2, l2) in zip(levels, levels[1:]):
        dt_h = (t2 - t1).total_seconds() / 3600
        if dt_h <= 0 or dt_h * 60 > GAP_MIN:
            continue
        i = bisect.bisect_left(starts, t2 + timedelta(minutes=1)) - 1      # the last run that started before t2
        if i >= 0 and runs[i][1] + timedelta(minutes=SETTLE_MIN) > t1:
            continue                                                         # the motor ran (or just stopped) here
        if l2 - l1 > OTHER_FILL_PCT:
            continue                                                         # water came in from elsewhere
        h = ist(t1).hour
        drop[h] += l1 - l2                  # net change: the small ups and downs of one echo cancel out
        hours[h] += dt_h
    seen = sum(hours)
    overall = sum(drop) / seen if seen else None
    if overall is not None:
        overall = max(0.0, overall)
    rates = [round(max(0.0, drop[h] / hours[h]), 2) if hours[h] >= 0.5 else None for h in range(24)]
    if overall is not None:
        rates = [r if r is not None else round(overall, 2) for r in rates]
    return {"rates": rates, "overall": round(overall, 2) if overall is not None else None, "hours_seen": round(seen, 1)}


def _recent_rate(levels: list[tuple[datetime, float]], runs, now: datetime) -> float | None:
    """% per hour the tank fell over the last 90 minutes with the motor off (None if it can't be told)."""
    since = now - timedelta(minutes=90)
    if runs and runs[-1][1] + timedelta(minutes=SETTLE_MIN) > since:
        since = runs[-1][1] + timedelta(minutes=SETTLE_MIN)
    pts = [(t, l) for t, l in levels if t >= since]
    if len(pts) < 2 or (pts[-1][0] - pts[0][0]) < timedelta(minutes=30):
        return None
    hours = (pts[-1][0] - pts[0][0]).total_seconds() / 3600
    return max(0.0, (pts[0][1] - pts[-1][1]) / hours)


def forecast(db: Session, dev: Device, now: datetime | None = None) -> dict:
    now = now or utcnow()
    return _cached((dev.device_id, "forecast"), 60, lambda: _forecast(db, dev, now))


def _forecast(db: Session, dev: Device, now: datetime) -> dict:
    tank = _main_tank(db, dev)
    th = _thresholds(dev)
    st = dev.status or {}
    motor = st.get("motor") or {}
    s = dev.settings or {}
    out = {"tank": tank.device_id if tank else None, "level": None, "motor_on": bool(motor.get("on")), **th,
           "state": "unknown", "rate_pct_h": None, "full_at": None, "low_at": None, "empty_at": None,
           "auto_start": False, "why_no_auto": "", "lasts_h": None, "litres_left": None, "capacity_l": None,
           "busiest_hour": None, "profile": None, "history_days": 0, "confidence": "none",
           "smart_fill": {"on": bool(s.get("smart_fill")), "last": s.get("smart_fill_last")}}
    if tank is None:
        out["why"] = "No overhead tank sensor."
        return out
    since = now - timedelta(days=HISTORY_DAYS)
    levels = _levels(db, dev, tank.device_id, since)
    runs = _runs(_events(db, dev, since), since, now)
    level = _good_level(_sensor_now(dev, tank.device_id, "O"))
    if level is None and levels:
        level = levels[-1][1]
    if level is None:
        out["why"] = "No reading from the overhead tank yet."
        return out
    cap = num((tank.settings or {}).get("capacity_l"))
    out.update(level=round(level, 1), capacity_l=cap, litres_left=round(level / 100 * cap) if cap else None)
    if levels:
        out["history_days"] = round((levels[-1][0] - levels[0][0]).total_seconds() / 86400, 1)
    prof = use_profile(levels, runs)
    out["confidence"] = ("none" if prof["hours_seen"] < 6 else "low" if out["history_days"] < 2
                         else "medium" if out["history_days"] < 7 else "high")
    if prof["overall"] is not None:
        out["profile"] = prof["rates"]
        out["busiest_hour"] = max(range(24), key=lambda h: prof["rates"][h])

    if motor.get("on"):                     # filling now: how soon is it full?
        start = runs[-1][0] if runs else now
        pts = [(t, l) for t, l in levels if t >= start]
        rate = None
        if len(pts) >= 2 and (pts[-1][0] - pts[0][0]) >= timedelta(minutes=2):
            rate = (pts[-1][1] - pts[0][1]) / ((pts[-1][0] - pts[0][0]).total_seconds() / 3600)
        if rate is None or rate <= 0:
            pump = pump_health(db, dev, now)
            base = pump.get("current_pct_min") or pump.get("baseline_pct_min")
            rate = base * 60 if base else None
        out["state"] = "filling"
        if rate and rate > 0:
            out["rate_pct_h"] = round(-rate, 1)
            out["full_at"] = (now + timedelta(hours=max(0.0, th["high"] - level) / rate)).isoformat()
        return out

    if prof["overall"] is None:
        recent = _recent_rate(levels, runs, now)
        if recent is None:
            out["why"] = "Still learning how this home uses water (needs a few hours of readings)."
            return out
        rates = [recent] * 24
    else:
        rates = prof["rates"]
    recent = _recent_rate(levels, runs, now)
    ground = _good_level(_sensor_now(dev, None, "G"))
    if motor.get("fault"):
        out["why_no_auto"] = "The motor stopped with a fault."
    elif motor.get("mode") == "PAUSED":
        out["why_no_auto"] = "Automatic control is paused."
    elif ground is not None and ground <= th["gmin"] + 2:
        out["why_no_auto"] = "The ground tank is too low for the pump."
    can_auto = not out["why_no_auto"]

    t, lvl = now, level
    rate_now = None
    while t < now + timedelta(hours=HORIZON_H):
        r = rates[ist(t).hour]
        if recent is not None and t < now + timedelta(hours=2):
            r = 0.6 * recent + 0.4 * r      # the next two hours lean on what is happening right now
        if rate_now is None:
            rate_now = r
        lvl -= r * STEP_MIN / 60
        t += timedelta(minutes=STEP_MIN)
        if out["low_at"] is None and lvl <= th["low"] < level:
            out["low_at"] = t.isoformat()
            if can_auto:
                out["auto_start"] = True
                break
        if lvl <= EMPTY_PCT:
            out["empty_at"] = t.isoformat()
            break
    out["rate_pct_h"] = round(rate_now or 0, 1)
    end = out["low_at"] if out["auto_start"] else out["empty_at"]
    out["lasts_h"] = round((datetime.fromisoformat(end) - now).total_seconds() / 3600, 1) if end else None
    out["state"] = "using" if (rate_now or 0) >= 0.3 else "steady"
    return out


# ---------- pump health ----------

def pump_health(db: Session, dev: Device, now: datetime | None = None) -> dict:
    now = now or utcnow()
    return _cached((dev.device_id, "pump"), 300, lambda: _pump_health(db, dev, now))


def _pump_health(db: Session, dev: Device, now: datetime) -> dict:
    tank = _main_tank(db, dev)
    out = {"status": "learning", "score": None, "unit": "%/min", "current": None, "baseline": None,
           "current_pct_min": None, "baseline_pct_min": None, "runs": 0, "weekly": [], "dry_runs_30d": 0,
           "faults_30d": 0, "since": None, "tips": []}
    if tank is None:
        out["why"] = "No overhead tank sensor."
        return out
    s = dev.settings or {}
    start = now - timedelta(days=PUMP_DAYS)
    since_service = None
    if s.get("last_service_at"):
        try:
            since_service = aware(datetime.fromisoformat(s["last_service_at"]))
        except ValueError:
            since_service = None
    levels = _levels(db, dev, tank.device_id, start - timedelta(hours=1))
    runs = [r for r in _runs(_events(db, dev, start), start, now) if r[1] < now - timedelta(minutes=1)]
    times = [t for t, _ in levels]
    cap = num((tank.settings or {}).get("capacity_l"))
    good: list[tuple[datetime, float, float]] = []      # (start, % per minute, minutes)
    dry = 0
    for a, b in runs:
        minutes = (b - a).total_seconds() / 60
        if minutes < PUMP_MIN_RUN_MIN:
            continue
        i = bisect.bisect_right(times, a) - 1
        j = bisect.bisect_left(times, b)
        if i < 0 or (a - times[i]) > timedelta(minutes=15) or j >= len(times) or (times[j] - b) > timedelta(minutes=15):
            continue
        rise = levels[j][1] - levels[i][1]
        if rise <= 0.5:
            if a > now - timedelta(days=30):
                dry += 1
            continue
        good.append((a, rise / minutes, minutes))
    out["runs"] = len(good)
    out["dry_runs_30d"] = dry
    out["faults_30d"] = len(db.scalars(select(Alert.id).where(
        Alert.controller_id == dev.device_id, Alert.kind.in_(("no_rise", "motor_fault")),
        Alert.started_at >= now - timedelta(days=30))).all())
    to_unit = (lambda pct: round(pct / 100 * cap, 1)) if cap else (lambda pct: round(pct, 2))  # noqa: E731
    if cap:
        out["unit"] = "L/min"

    weeks = []
    for w in range(11, -1, -1):
        w_end = now - timedelta(days=7 * w)
        w_runs = [rate for t, rate, _ in good if w_end - timedelta(days=7) <= t < w_end]
        weeks.append({"week_end": w_end.date().isoformat(), "runs": len(w_runs),
                      "rate": to_unit(statistics.median(w_runs)) if w_runs else None})
    out["weekly"] = weeks

    base_from = max([d for d in (since_service, aware(dev.installed_at), start) if d is not None])
    base_runs = [rate for t, rate, _ in good if t >= base_from][:10]
    if len(base_runs) < 5:
        base_runs = sorted((rate for _, rate, _ in good), reverse=True)[: max(5, len(good) // 4)]  # its best runs
    recent = [rate for t, rate, _ in good if t >= now - timedelta(days=7)]
    if len(recent) < 3:
        recent = [rate for _, rate, _ in good[-5:]]
    out["since"] = base_from.isoformat()
    if len(good) < 6 or not base_runs or not recent:
        out["why"] = "Learning: the score appears after about 6 motor runs of 4 minutes or more."
        return out
    baseline, current = statistics.median(base_runs), statistics.median(recent)
    score = max(0, min(100, round(100 * current / baseline))) if baseline > 0 else None
    out.update(score=score, baseline=to_unit(baseline), current=to_unit(current),
               baseline_pct_min=round(baseline, 3), current_pct_min=round(current, 3))
    if score is None:
        return out
    out["status"] = "good" if score >= PUMP_GOOD else "watch" if score >= PUMP_WATCH else "check"
    if out["status"] != "good":
        out["tips"].append(f"The pump fills the tank about {100 - score}% slower than it used to.")
        out["tips"].append("Common causes: a worn impeller, a leaking foot valve, a clogged strainer or suction pipe, "
                           "air in the suction line, or low voltage.")
    if dry:
        out["tips"].append(f"{dry} run(s) in the last 30 days didn't raise the tank at all (no water at the source, or the pump lost its prime).")
    return out


def check_pump_health(db: Session) -> int:
    """Housekeeping: raise "pump getting slow" once (owner + technician), clear it when the pump is back to normal."""
    from . import alerts
    raised = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))):
        p = _pump_health(db, dev, utcnow())
        active = db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.kind == "pump_slow",
                                                Alert.cleared_at.is_(None))).first()
        if p["status"] == "check" and active is None:
            alerts._raise(db, dev, "pump_slow", "", f"Pump health {p['score']}/100: the pump fills the tank {100 - p['score']}% "
                                                     "slower than it used to. Ask your technician to check it before it fails.")
            tech = db.get(User, dev.technician_id) if dev.technician_id else None
            if tech is not None and tech.email:
                alerts.deliver(tech.email, tech.phone or "", "Pump getting slow: " + dev.device_id,
                               f"{dev.device_id} ({dev.location or 'no location'}): pump health {p['score']}/100. "
                               f"It fills {p['current']} {p['unit']} now, {p['baseline']} {p['unit']} before.", name=tech.name)
            raised += 1
        elif active is not None and p["score"] is not None and p["score"] >= 80:
            active.cleared_at = utcnow()
    db.commit()
    return raised


# ---------- smart fill ----------

def smart_fill_due(dev: Device, f: dict, now: datetime) -> bool:
    """Fill now if the tank would reach its low mark during the busiest hour of the day, which starts soon."""
    if not f.get("smart_fill", {}).get("on") or f.get("busiest_hour") is None or f["confidence"] in ("none", "low"):
        return False
    if f["motor_on"] or f["why_no_auto"] or f["level"] is None or f["level"] >= f["high"] - 10:
        return False
    local = ist(now)
    busy = local.replace(hour=f["busiest_hour"], minute=0, second=0, microsecond=0)
    if busy < local:
        busy += timedelta(days=1)
    lead = (busy - local).total_seconds() / 60
    if not SMART_FILL_LEAD_MIN[0] <= lead <= SMART_FILL_LEAD_MIN[1]:
        return False
    last = (dev.settings or {}).get("smart_fill_last")
    if last and ist(aware(datetime.fromisoformat(last))).date() == local.date():
        return False                                              # once a day at most
    low_at = f.get("low_at") or f.get("empty_at")
    if not low_at:
        return False
    low_local = ist(aware(datetime.fromisoformat(low_at)))
    return low_local <= busy + timedelta(hours=1)                 # it would run low before the busy hour is over


def smart_fill_tick(db: Session, now: datetime | None = None) -> int:
    """Housekeeping: start "fill to full" on the controllers whose owner turned smart fill on, when it's due."""
    from .routers.devices import queue_command, to_out
    from .routers.firmware import fw_tuple
    now = now or utcnow()
    n = 0
    for dev in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))):
        s = dev.settings or {}
        if not s.get("smart_fill") or _future(s.get("away_until")) or not to_out(dev).online:
            continue
        if fw_tuple(dev.fw_version) < fw_tuple("0.3.9"):
            continue
        f = _forecast(db, dev, now)
        if not smart_fill_due(dev, f, now):
            continue
        owner = db.get(User, dev.owner_id)
        if owner is None:
            continue
        queue_command(db, dev.device_id, "MOTOR FILL", owner)
        dev.settings = {**s, "smart_fill_last": now.isoformat()}
        log.info("Smart fill: %s (tank %.0f%%, busiest hour %s:00)", dev.device_id, f["level"], f["busiest_hour"])
        n += 1
    db.commit()
    return n
