"""Analytics page for each login. GET /api/analytics returns the numbers for the caller's role."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_user, get_visible_controller, visible_devices_query
from ..models import Command, Device, FirmwareBuild, Issue, MotorEvent, User, utcnow
from .devices import as_aware
from .issues import _visible_issues_query
from .stats import _motor_minutes

router = APIRouter(prefix="/analytics", tags=["analytics"])

LOCAL_TZ = datetime.now().astimezone().tzinfo  # days are counted in the server PC's time zone


def _online(d: Device, now) -> bool:
    seen = as_aware(d.last_seen)
    return bool(seen and (now - seen).total_seconds() < config.OFFLINE_AFTER_SECONDS)


def _local_day_start(dt: datetime) -> datetime:
    return dt.astimezone(LOCAL_TZ).replace(hour=0, minute=0, second=0, microsecond=0)


@router.get("")
def analytics(
    controller: str | None = None, days: int = 7,
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    days = min(max(days, 1), 30)
    if user.role == "owner":
        return _owner(db, user, controller, days)
    if user.role == "technician":
        return _technician(db, user)
    if user.role == "supporter":
        return _supporter(db, user)
    return _developer(db, days)


def _owner(db: Session, user: User, controller: str | None, days: int) -> dict:
    if not controller:
        raise HTTPException(400, "controller is required")
    dev = get_visible_controller(db, user, controller.upper())
    now = utcnow()
    today = _local_day_start(now)
    first_day = today - timedelta(days=days - 1)
    events = db.scalars(
        select(MotorEvent)
        .where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= first_day - timedelta(days=1))
        .order_by(MotorEvent.ts)
    ).all()

    run_per_day = []
    for i in range(days):
        start = first_day + timedelta(days=i)
        end = min(start + timedelta(days=1), now)
        in_day = [e for e in events if as_aware(e.ts) < end]
        minutes, starts = _motor_minutes(in_day, start, end)
        run_per_day.append({"date": start.date().isoformat(), "minutes": minutes, "starts": starts})

    recent = [e for e in events if as_aware(e.ts) >= first_day]
    history = [
        {"ts": e.ts, "on": e.motor_on, "mode": e.mode, "reason": e.reason} for e in reversed(recent)
    ][:3000]
    schedule_log = [h for h in history if "sched" in f"{h['mode']} {h['reason']}".lower()]
    return {
        "role": "owner", "controller": dev.device_id, "days": days,
        "run_per_day": run_per_day,
        "total_run_minutes": round(sum(d["minutes"] for d in run_per_day), 1),
        "total_starts": sum(d["starts"] for d in run_per_day),
        "motor_history": history,
        "schedule_log": schedule_log,
    }


def _months_back(now: datetime, n: int) -> list[str]:
    y, m = now.year, now.month
    out = []
    for _ in range(n):
        out.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return list(reversed(out))


def _technician(db: Session, user: User) -> dict:
    now = utcnow()
    devices = db.scalars(visible_devices_query(user)).all()
    owners = {u.id: u for u in db.scalars(select(User).where(User.created_by_id == user.id, User.role == "owner"))}

    months = _months_back(now.astimezone(LOCAL_TZ), 12)
    installs = Counter(
        as_aware(d.installed_at).astimezone(LOCAL_TZ).strftime("%Y-%m")
        for d in devices if d.kind == "motor" and d.installed_at
    )
    online = sum(1 for d in devices if _online(d, now))

    alerts = []
    for oid, o in owners.items():
        mine = [d for d in devices if d.owner_id == oid]
        sensors_off = sum(1 for d in mine if d.kind == "sensor" and not _online(d, now))
        ctrl_off = sum(1 for d in mine if d.kind == "motor" and not _online(d, now))
        sensor_errors = sum(
            1 for d in mine if d.kind == "motor"
            for s in (d.status or {}).get("sensors", []) if s.get("flags", 0) & 1
        )
        alerts.append({
            "owner_id": oid, "owner": o.name or o.email, "added_at": o.created_at, "devices": len(mine),
            "sensor_offline": sensors_off, "device_offline": ctrl_off, "sensor_error": sensor_errors,
        })
    alerts.sort(key=lambda a: -(a["sensor_offline"] + a["device_offline"] + a["sensor_error"]))

    issues = db.scalars(_visible_issues_query(user)).all()

    # Motor run time per day (last 7 days, all of this technician's controllers together)
    ctrl_ids = [d.device_id for d in devices if d.kind == "motor"]
    owner_of = {d.device_id: d.owner_id for d in devices}
    today = _local_day_start(now)
    first_day = today - timedelta(days=6)
    events = db.scalars(
        select(MotorEvent).where(MotorEvent.controller_id.in_(ctrl_ids), MotorEvent.ts >= first_day - timedelta(days=1))
        .order_by(MotorEvent.ts)
    ).all() if ctrl_ids else []
    run_per_day = []
    for i in range(7):
        start = first_day + timedelta(days=i)
        end = min(start + timedelta(days=1), now)
        minutes = starts = 0
        for cid in ctrl_ids:
            m, s = _motor_minutes([e for e in events if e.controller_id == cid and as_aware(e.ts) < end], start, end)
            minutes += m
            starts += s
        run_per_day.append({"date": start.date().isoformat(), "minutes": round(minutes, 1), "starts": starts})
    history = db.scalars(
        select(MotorEvent).where(MotorEvent.controller_id.in_(ctrl_ids), MotorEvent.ts >= now - timedelta(days=30))
        .order_by(MotorEvent.ts.desc()).limit(500)
    ).all() if ctrl_ids else []
    recent_events = [
        {"ts": e.ts, "controller": e.controller_id, "on": e.motor_on, "reason": e.reason, "mode": e.mode,
         "owner": (owners.get(owner_of.get(e.controller_id)) and (owners[owner_of[e.controller_id]].name or owners[owner_of[e.controller_id]].email)) or ""}
        for e in history
    ]
    commands = Counter(c.status for c in db.scalars(
        select(Command).where(Command.controller_id.in_(ctrl_ids), Command.created_at >= now - timedelta(days=30))
    )) if ctrl_ids else Counter()
    levels = []
    for d in devices:
        if d.kind != "motor":
            continue
        for s in (d.status or {}).get("sensors", []):
            if s.get("level") is not None and s.get("level", -1) >= 0:
                o = owners.get(d.owner_id)
                levels.append({"owner": (o.name or o.email) if o else d.device_id, "sensor": s.get("id"),
                               "type": s.get("type"), "level": round(float(s["level"]), 1)})
    kinds = {k: {"online": sum(1 for d in devices if d.kind == k and _online(d, now)),
                 "total": sum(1 for d in devices if d.kind == k)} for k in ("motor", "sensor")}
    return {
        "role": "technician",
        "installations_per_month": [{"month": m, "count": installs.get(m, 0)} for m in months],
        "devices": {"online": online, "offline": len(devices) - online, "total": len(devices)},
        "kinds": kinds,
        "users": len(owners),
        "run_per_day": run_per_day,
        "recent_events": recent_events,
        "commands_30d": {k: commands.get(k, 0) for k in ("pending", "sent", "done", "failed")},
        "levels": levels,
        "alerts_per_user": alerts,
        "open_requests_to_supporter": sum(1 for i in issues if i.status == "escalated"),
        "owner_issues_open": sum(1 for i in issues if i.status in ("open", "in_progress")),
    }


def _supporter(db: Session, user: User) -> dict:
    issues = db.scalars(_visible_issues_query(user)).all()
    requests = [i for i in issues if i.escalated_at or i.status == "escalated" or i.supporter_id]
    resolved = [i for i in requests if i.status == "resolved" and i.resolved_at]
    hours = [
        (as_aware(i.resolved_at) - as_aware(i.escalated_at or i.created_at)).total_seconds() / 3600 for i in resolved
    ]
    common = Counter(i.title.strip().lower() for i in requests).most_common(6)
    techs = {u.id: u for u in db.scalars(select(User).where(User.role == "technician"))}
    per_tech = Counter(i.technician_id for i in requests)
    return {
        "role": "supporter",
        "requests": {
            "open": sum(1 for i in requests if i.status != "resolved"),
            "resolved": sum(1 for i in requests if i.status == "resolved"),
            "total": len(requests),
        },
        "avg_resolve_hours": round(sum(hours) / len(hours), 1) if hours else None,
        "most_common": [{"title": t, "count": c} for t, c in common],
        "per_technician": [
            {"technician": (techs[t].name or techs[t].email) if t in techs else "No technician", "count": c}
            for t, c in per_tech.most_common()
        ],
    }


def _developer(db: Session, days: int = 14) -> dict:
    now = utcnow()
    today = _local_day_start(now)
    first = today - timedelta(days=days - 1)
    devices = db.scalars(select(Device)).all()
    per_day: dict[str, dict[str, int]] = defaultdict(lambda: {"sensor": 0, "motor": 0})
    for d in devices:
        if d.programmed_at and as_aware(d.programmed_at) >= first:
            per_day[as_aware(d.programmed_at).astimezone(LOCAL_TZ).date().isoformat()][d.kind] += 1
    day_list = [(first + timedelta(days=i)).date().isoformat() for i in range(days)]

    week_ago = now - timedelta(days=7)
    builds = db.scalars(select(FirmwareBuild)).all()
    status_counts = Counter(b.status for b in builds)
    versions = Counter(f"{'Motor controller' if d.kind == 'motor' else 'Sensor'} {d.fw_version}"
                       for d in devices if d.fw_version)
    return {
        "role": "developer",
        "programmed_per_day": [{"date": d, **per_day[d]} for d in day_list],
        "programmed_this_week": {
            k: sum(1 for d in devices if d.kind == k and d.programmed_at and as_aware(d.programmed_at) >= week_ago)
            for k in ("sensor", "motor")
        },
        "firmware_versions": [{"version": v, "count": c} for v, c in versions.most_common()],
        "builds": {
            # built here = produced a .bin (boards flashed by hand from the .ino are not counted as builds)
            "compiled": sum(1 for b in builds if b.bin_path),
            "compile_failed": status_counts.get("compile_failed", 0),
            "uploaded": status_counts.get("uploaded", 0),
            "upload_failed": status_counts.get("upload_failed", 0),
            "total": len(builds),
        },
    }
