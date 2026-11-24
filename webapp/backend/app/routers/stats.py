"""Numbers for each role's dashboard and analytics."""
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..db import get_db
from ..deps import current_user, visible_devices_query
from ..models import Issue, MotorEvent, User, utcnow
from .devices import as_aware
from .issues import _visible_issues_query

router = APIRouter(prefix="/stats", tags=["analytics"])


def _motor_minutes(events: list[MotorEvent], since, now) -> tuple[float, int]:
    """Minutes the motor ran after 'since', and number of starts."""
    minutes, starts, on_at = 0.0, 0, None
    for e in events:
        ts = as_aware(e.ts)
        if e.motor_on and on_at is None:
            on_at = ts
            if ts >= since:
                starts += 1
        elif not e.motor_on and on_at is not None:
            start = max(on_at, since)
            if ts > start:
                minutes += (ts - start).total_seconds() / 60
            on_at = None
    if on_at is not None:
        minutes += (now - max(on_at, since)).total_seconds() / 60
    return round(minutes, 1), starts


@router.get("")
def stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    now = utcnow()
    devices = db.scalars(visible_devices_query(user)).all()
    online = sum(
        1 for d in devices
        if d.last_seen and (now - as_aware(d.last_seen)).total_seconds() < config.OFFLINE_AFTER_SECONDS
    )
    issues = db.scalars(_visible_issues_query(user)).all()
    by_status: dict[str, int] = {}
    for i in issues:
        by_status[i.status] = by_status.get(i.status, 0) + 1

    controllers = [d.device_id for d in devices if d.kind == "motor"]
    week_ago = now - timedelta(days=7)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    events = db.scalars(
        select(MotorEvent)
        .where(MotorEvent.controller_id.in_(controllers), MotorEvent.ts >= week_ago - timedelta(days=1))
        .order_by(MotorEvent.ts)
    ).all() if controllers else []
    motor = {}
    for cid in controllers:
        ev = [e for e in events if e.controller_id == cid]
        today_min, today_starts = _motor_minutes(ev, day_start, now)
        week_min, week_starts = _motor_minutes(ev, week_ago, now)
        motor[cid] = {
            "minutes_today": today_min, "starts_today": today_starts,
            "minutes_7d": week_min, "starts_7d": week_starts,
        }

    out = {
        "devices": {
            "total": len(devices),
            "motor_controllers": len(controllers),
            "sensors": len(devices) - len(controllers),
            "online": online,
            "offline": len(devices) - online,
        },
        "issues": by_status,
        "motor": motor,
    }
    if user.role in ("developer", "supporter"):
        counts = dict(db.execute(select(User.role, func.count()).group_by(User.role)).all())
        out["accounts"] = counts
    elif user.role == "technician":
        out["accounts"] = {"my_owners": db.scalar(
            select(func.count()).select_from(User).where(User.created_by_id == user.id)
        )}
    return out
