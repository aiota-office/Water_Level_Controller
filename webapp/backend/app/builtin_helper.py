"""Built-in JALOTA helper: answers common questions about one site from its own records with plain rules.

No AI model, no key, no internet and no cost: it always works, and it is what the AI helper falls back to when
Claude or a local model is not available. It understands the usual questions (why the motor started or did not
start, is it offline, tank levels, how long the water lasts, pump health, alerts, usage, service)."""
from __future__ import annotations

import logging
import re
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import alerts, config, insights, smart
from .models import Alert, Device, DeviceEvent, MotorEvent, utcnow

log = logging.getLogger("wlc.builtin")


def _t(dt) -> str:
    if not dt:
        return "never"
    return insights.ist(insights.aware(dt)).strftime("%d %b %H:%M")


def _has(q: str, *words: str) -> bool:
    return any(re.search(r"\b" + w, q) for w in words)


def _levels(st: dict) -> dict:
    out = {}
    for x in st.get("sensors") or []:
        lv = x.get("level")
        out[x.get("type")] = float(lv) if lv is not None and float(lv) >= 0 else None
    return out


def _state(db: Session, dev: Device):
    now = utcnow()
    st = dev.status or {}
    seen = insights.aware(dev.last_seen)
    online = bool(seen and (now - seen).total_seconds() < config.OFFLINE_AFTER_SECONDS)
    return now, st, st.get("motor") or {}, st.get("thresholds") or {}, online


def answer(db: Session, dev: Device, question: str) -> str:
    q = question.lower()
    now, st, motor, th, online = _state(db, dev)
    lv = _levels(st)
    oh, gr = lv.get("O"), lv.get("G")
    s = insights.site_settings(dev)

    def last_events(on: bool | None = None, n: int = 5):
        stmt = select(MotorEvent).where(MotorEvent.controller_id == dev.device_id).order_by(MotorEvent.ts.desc()).limit(n)
        if on is not None:
            stmt = stmt.where(MotorEvent.motor_on == on)
        return db.scalars(stmt).all()

    # --- offline / connection
    if _has(q, "offline", "online", "connect", "wifi", "wi-fi", "internet", "not reporting", "last seen", "heard"):
        if online:
            sig = f" Wi-Fi signal is {st['wifi_rssi']} dBm." if st.get("wifi_rssi") else ""
            return f"The controller is online. Its last report was at {_t(dev.last_seen)}.{sig}"
        return (f"The controller is offline. It was last heard at {_t(dev.last_seen)}. Check that it has power and that the Wi-Fi router is on. "
                "While it is offline the motor keeps working by its own settings, but the app gets no updates.")

    # --- why did the motor start
    if _has(q, "why") and _has(q, "start", "turn on", "turned on", "switch on", "switched on", "run", "ran", "on") and not any(w in q for w in ("not", "n't", "didnt", "never", "wont", "stopped")):
        ev = last_events(True, 1)
        if not ev:
            return "I can't find any motor start in the records yet."
        e = ev[0]
        why = {"auto": "it was in Auto mode and the overhead tank was below the start level",
               "manual": "someone pressed Turn ON", "schedule": "a schedule started it"}.get((e.mode or "").lower(), "")
        extra = f" The controller gave this reason: {e.reason}." if e.reason else ""
        return f"The motor last started at {_t(e.ts)} in {e.mode or 'unknown'} mode" + (f", because {why}." if why else ".") + extra

    # --- why did it not start / is it not running
    if _has(q, "not start", "n't start", "didnt start", "never start", "won't start", "wont start", "not run", "not working", "not pump", "not fill", "stopped", "why") and _has(q, "motor", "pump", "start", "run", "fill", "stop", "work"):
        reasons = []
        if not online:
            reasons.append(f"the controller is offline (last heard {_t(dev.last_seen)}), so I can't see what it is doing now")
        if motor.get("fault"):
            reasons.append(f"the motor has a fault: {motor['fault']}")
        if s["away_until"]:
            reasons.append(f"Away mode is on until {_t(s['away_until'])}, so schedules are off")
        if (motor.get("mode") or "").lower() in ("manual", "paused", "off"):
            reasons.append(f"automatic control is paused (mode {motor.get('mode')}); press Auto to resume")
        low, gmin, high = th.get("low"), th.get("gmin"), th.get("high")
        if oh is None and "O" in lv:
            reasons.append("the overhead tank sensor shows an error or has gone silent, so the motor stays off for safety")
        if gr is None and "G" in lv:
            reasons.append("the ground tank sensor shows an error or has gone silent")
        if gr is not None and gmin is not None and gr <= gmin:
            reasons.append(f"the ground tank is at {gr:.0f}%, at or below its minimum of {gmin}%, so the pump waits to avoid running dry")
        if oh is not None and low is not None and oh > low:
            reasons.append(f"the overhead tank is at {oh:.0f}%, still above the start level of {low}%")
        if oh is not None and high is not None and oh >= high:
            reasons.append(f"the overhead tank is already at {oh:.0f}%, at or above the stop level of {high}%")
        offs = last_events(False, 1)
        if offs and (now - insights.aware(offs[0].ts)) < timedelta(minutes=int(th.get("minoff") or 5)):
            reasons.append("the pump is resting after its last run")
        if reasons:
            return "Possible reasons: " + "; ".join(reasons) + "."
        ev = last_events(None, 1)
        return ("I can't see a reason in the current data: the controller is online, there is no fault and the levels are in range. "
                + (f"The last motor change was {'ON' if ev[0].motor_on else 'OFF'} at {_t(ev[0].ts)}. " if ev else "")
                + "If it still does not work, call your technician.")

    # --- levels / tank
    if _has(q, "level", "tank", "water", "how much", "full", "empty", "percent", "%") and not _has(q, "last", "forecast", "used", "usage", "litre", "liter", "unit", "bill", "electric"):
        if not lv:
            return "No tank levels have been reported yet."
        parts = []
        if "O" in lv:
            parts.append("Overhead tank: " + (f"{lv['O']:.0f}%" if lv["O"] is not None else "no reading (sensor error or silent)"))
        if "G" in lv:
            parts.append("Ground tank: " + (f"{lv['G']:.0f}%" if lv["G"] is not None else "no reading (sensor error or silent)"))
        return ". ".join(parts) + f". Last report {_t(dev.last_seen)}" + ("" if online else " (controller is offline, so these may be old)") + "."

    # --- forecast
    if _has(q, "last", "forecast", "run out", "running out", "how long", "when will", "coming up", "empty"):
        try:
            f = smart.forecast(db, dev, now)
        except Exception:  # noqa: BLE001
            f = {}
        if f.get("level") is None:
            return "There is not enough data for a forecast yet."
        out = f"The overhead tank is at {f['level']}%, using about {f['rate_pct_h']}% per hour."
        if f.get("empty_at"):
            out += f" It will run out around {_t(f['empty_at'])}" + (f" ({f['why_no_auto']})." if f.get("why_no_auto") else ".")
        if f.get("auto_start") and f.get("low_at"):
            out += f" The motor should start by itself around {_t(f['low_at'])}."
        if f.get("full_at"):
            out += f" It should be full around {_t(f['full_at'])}."
        return out

    # --- pump health
    if _has(q, "pump health", "health", "slow", "pump"):
        try:
            p = smart.pump_health(db, dev, now)
        except Exception:  # noqa: BLE001
            p = {}
        if p.get("score") is None:
            return "Pump health needs a few motor runs before it can be scored."
        return (f"Pump health is {p['score']}/100 ({p['status']}). It fills {p['current']} {p['unit']} now, against {p['baseline']} {p['unit']} "
                f"when new or serviced, with {p['dry_runs_30d']} runs without water in the last 30 days."
                + (" A score under 70 means the pump is getting slow and should be checked." if p["score"] < 70 else ""))

    # --- alerts
    if _has(q, "alert", "warning", "problem", "fault", "error", "issue"):
        rows = db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.started_at >= now - timedelta(days=14))
                          .order_by(Alert.started_at.desc()).limit(5)).all()
        if not rows:
            return "No alerts in the last 14 days."
        lines = [f"{_t(a.started_at)}: {alerts.KINDS.get(a.kind, ('', a.kind, ''))[1]}, {'still active' if a.cleared_at is None else 'cleared ' + _t(a.cleared_at)}" for a in rows]
        return "Latest alerts: " + "; ".join(lines) + "."

    # --- usage
    if _has(q, "used", "usage", "litre", "liter", "unit", "bill", "electric", "power", "kwh", "cost", "hour", "minutes", "today", "week", "month"):
        try:
            u = insights.usage(db, dev, now)
        except Exception:  # noqa: BLE001
            return "I can't work out the usage right now."
        out = []
        for name, p in u["periods"].items():
            bit = f"{name}: motor ran {p['minutes']:.0f} min in {p['starts']} starts"
            if p["litres"] is not None:
                bit += f", about {p['litres']} litres"
            if p["units"] is not None:
                bit += f", about {p['units']} units of electricity"
            out.append(bit)
        return "; ".join(out) + ". These are estimates from the motor's run time."

    # --- service
    if _has(q, "service", "maintenance", "due"):
        try:
            sv = insights.service_state(db, dev, now)
        except Exception:  # noqa: BLE001
            return "I can't check the service status right now."
        return ("Service is due: " + sv["why"] + ".") if sv["due"] else f"Service is not due. The motor has run {sv['hours_since']} h since the last service."

    # --- recent history
    if _has(q, "history", "recent", "happened", "events", "log", "yesterday", "last"):
        rows = db.scalars(select(DeviceEvent).where(DeviceEvent.controller_id == dev.device_id).order_by(DeviceEvent.ts.desc()).limit(5)).all()
        if rows:
            return "Latest controller events: " + "; ".join(f"{_t(e.ts)} {e.text}" for e in rows) + "."
        ev = last_events(None, 5)
        if ev:
            return "Latest motor changes: " + "; ".join(f"{_t(e.ts)} {'ON' if e.motor_on else 'OFF'} ({e.mode})" for e in ev) + "."
        return "There are no recent events in the records."

    # --- nothing matched: give the current picture
    bits = [f"The controller is {'online' if online else 'offline'}", f"the motor is {'ON' if motor.get('on') else 'OFF'}"]
    if oh is not None:
        bits.append(f"overhead tank {oh:.0f}%")
    if gr is not None:
        bits.append(f"ground tank {gr:.0f}%")
    return (", ".join(bits) + ". I can answer questions such as: Why did the motor start? Why isn't the motor running? Is the controller offline? "
            "What are the tank levels? How long will the water last? How is the pump health? Any alerts? How much water or electricity was used?")


# Questions the rules answer exactly and instantly, so no AI model has to be waited for
_FAST = [r"\boffline\b", r"\bonline\b", r"last seen", r"\bconnected\b", r"not reporting",
         r"\blevels?\b", r"how full", r"water (is )?(left|in)", r"run(ning)? out", r"how long.*(last|water)", r"when will.*(start|empty|full)",
         r"\balerts?\b", r"any (faults?|problems?|errors?|issues?)", r"pump health", r"\bservice\b|maintenance",
         r"\b(used|usage|electricity|units|kwh|bill)\b", r"why.*(start|started|turn(ed)? on|ran)", r"why.*(not|n't|stopped).*(run|start|work|fill|pump)",
         r"(is|isn't|not).*(motor|pump).*(running|working)"]


def is_fast(question: str) -> bool:
    q = question.lower().strip()
    return len(q.split()) <= 14 and any(re.search(p, q) for p in _FAST)
