"""Things every page may read: the home page figures (no login needed) and the admin's announcements for this login."""
from fastapi import APIRouter, Depends
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_user
from ..models import Announcement, AppSetting, User, utcnow
from .admin import get_settings, installed_count

router = APIRouter(tags=["public"])


@router.get("/public/figures")
def figures(db: Session = Depends(get_db)):
    """The three numbers on the home page. `configured` is false until the admin saves them in Settings; the home page
    then keeps its built-in sample figures."""
    if db.get(AppSetting, "figures") is None:
        return {"configured": False}
    f = get_settings(db)["figures"]
    return {
        "configured": True,
        "sample": bool(f["sample"]),
        "installations": installed_count(db) if f["installations_auto"] else int(f["installations"]),
        "water_million_litres": float(f["water_million_litres"]),
        "energy_kwh": int(f["energy_kwh"]),
    }


@router.get("/announcements")
def my_announcements(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Announcements for this login that are switched on and not over yet."""
    now = utcnow()
    rows = db.scalars(select(Announcement).where(
        Announcement.active.is_(True), Announcement.starts_at <= now,
        or_(Announcement.ends_at.is_(None), Announcement.ends_at > now)).order_by(Announcement.id.desc())).all()
    return [{"id": a.id, "text": a.text, "level": a.level, "ends_at": a.ends_at}
            for a in rows if not a.roles or user.role in a.roles]
