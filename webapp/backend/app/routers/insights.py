"""Usage and electricity, service reminders, away mode, family logins, the summary email setting, the map and the
installation record."""
from datetime import timedelta
from functools import lru_cache

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import insights, smart
from ..db import get_db
from ..deps import current_user, get_visible_controller, require_control, require_roles
from ..models import Alert, Device, User, utcnow
from ..security import hash_secret
from .devices import _sync_schedules, as_aware

router = APIRouter(prefix="", tags=["insights"])
STAFF = ("developer", "technician", "supporter")


# ---------- usage, service, away (one controller) ----------

@router.get("/devices/{device_id}/usage")
def usage(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    s = insights.site_settings(dev)
    return {**insights.usage(db, dev), "service": insights.service_state(db, dev), "away_until": s["away_until"]}


@router.get("/devices/{device_id}/forecast")
def forecast(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """When the overhead tank needs the motor (or runs out), learned from how this home uses water, and how healthy
    the pump is (how fast it fills the tank now compared with when it was new)."""
    dev = get_visible_controller(db, user, device_id.upper())
    return {"forecast": smart.forecast(db, dev), "pump": smart.pump_health(db, dev)}


class SmartFillIn(BaseModel):
    on: bool


@router.put("/devices/{device_id}/smart-fill")
def set_smart_fill(device_id: str, body: SmartFillIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Smart fill: fill the tank before the busiest hour of the day when it would run low during it (firmware 0.3.9+)."""
    from .firmware import fw_tuple
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    if body.on and fw_tuple(dev.fw_version) < fw_tuple("0.3.9"):
        raise HTTPException(409, f"Smart fill needs controller firmware 0.3.9 or newer (this one runs {dev.fw_version or '?'}).")
    s = dict(dev.settings or {})
    if body.on:
        s["smart_fill"] = True
    else:
        s.pop("smart_fill", None)
    dev.settings = s
    db.commit()
    smart.clear_cache()
    return {"on": body.on}


class SiteIn(BaseModel):
    motor_hp: float | None = Field(default=None, ge=0, le=100)
    tariff: float | None = Field(default=None, ge=0, le=100)          # rupees per unit
    service_months: int | None = Field(default=None, ge=1, le=60)
    service_hours: int | None = Field(default=None, ge=10, le=20000)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    place: str | None = Field(default=None, max_length=300)           # street address worked out from lat/lon
    capacities: dict[str, float] | None = None                        # overhead sensor ID -> litres


@router.patch("/devices/{device_id}/site")
def set_site(device_id: str, body: SiteIn, user: User = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    """What the technician knows about the site: motor power, tariff, tank sizes, service interval, position."""
    dev = get_visible_controller(db, user, device_id.upper())
    s = dict(dev.settings or {})
    if "place" in body.model_fields_set:
        if (body.place or "").strip():
            s["place"] = body.place.strip()
        else:
            s.pop("place", None)
    for key in ("motor_hp", "tariff", "service_months", "service_hours", "lat", "lon"):
        if key in body.model_fields_set:
            v = getattr(body, key)
            if v in (None, 0) and key in ("motor_hp", "tariff", "lat", "lon") and v is None:
                s.pop(key, None)
            else:
                s[key] = v
    dev.settings = s
    for sid, litres in (body.capacities or {}).items():
        sensor = db.scalars(select(Device).where(Device.device_id == sid.upper(), Device.kind == "sensor",
                                                 Device.motor_ctrl_id == dev.device_id)).first()
        if sensor is None:
            raise HTTPException(404, f"{sid} is not a sensor of this controller")
        t = dict(sensor.settings or {})
        if litres and litres > 0:
            t["capacity_l"] = litres
        else:
            t.pop("capacity_l", None)
        sensor.settings = t
    db.commit()
    return {"ok": True}


@lru_cache(maxsize=256)
def _reverse(lat: float, lon: float) -> str:
    """Street address for a position, from OpenStreetMap's free Nominatim service ("" when it can't be worked out)."""
    try:
        r = httpx.get("https://nominatim.openstreetmap.org/reverse", timeout=8, headers={"User-Agent": "water-level-controller-webapp"},
                      params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 18, "addressdetails": 0})
        r.raise_for_status()
        return str(r.json().get("display_name") or "")
    except (httpx.HTTPError, ValueError):
        return ""


@router.get("/geo/reverse")
def reverse_geocode(lat: float, lon: float, user: User = Depends(require_roles(*STAFF))):
    """The address at a latitude/longitude, so the technician can see the position is right."""
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "That latitude/longitude is not on Earth.")
    place = _reverse(round(lat, 5), round(lon, 5))
    return {"place": place, "found": bool(place)}


@router.post("/devices/{device_id}/serviced")
def mark_serviced(device_id: str, user: User = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    dev.settings = {**(dev.settings or {}), "last_service_at": utcnow().isoformat()}
    for a in db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.kind == "service_due", Alert.cleared_at.is_(None))):
        a.cleared_at = utcnow()
    db.commit()
    return {"ok": True}


@router.get("/service/due")
def service_due(user: User = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    """Controllers (of this technician's owners) that are due for a service."""
    from ..deps import visible_devices_query
    out = []
    for dev in db.scalars(visible_devices_query(user).where(Device.kind == "motor")):
        st = insights.service_state(db, dev)
        if st["due"]:
            owner = db.get(User, dev.owner_id) if dev.owner_id else None
            out.append({"controller_id": dev.device_id, "location": dev.location, "owner_id": dev.owner_id,
                        "owner": (owner.name or owner.email) if owner else "", "why": st["why"]})
    return out


class AwayIn(BaseModel):
    days: int = Field(ge=1, le=60)


@router.post("/devices/{device_id}/away")
def away_on(device_id: str, body: AwayIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Holiday: the schedules stay saved but are taken off the controller until the owner is back."""
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    until = utcnow() + timedelta(days=body.days)
    dev.settings = {**(dev.settings or {}), "away_until": until.isoformat(), "away_resume": True}
    _sync_schedules(db, dev, user)
    db.commit()
    return {"away_until": until.isoformat()}


@router.delete("/devices/{device_id}/away")
def away_off(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev = get_visible_controller(db, user, device_id.upper())
    require_control(user)
    dev.settings = {k: v for k, v in (dev.settings or {}).items() if k not in ("away_until", "away_resume")}
    _sync_schedules(db, dev, user)
    db.commit()
    return {"ok": True}


# ---------- summary email ----------

class SummaryIn(BaseModel):
    mode: str | None = Field(default=None, pattern=r"^(daily|weekly)$")


@router.put("/me/summary")
def set_summary(body: SummaryIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != "owner" or user.parent_id:
        raise HTTPException(403, "The summary email is for the owner's account")
    user.summary = body.mode
    db.commit()
    return {"summary": user.summary}


# ---------- family logins ----------

class FamilyIn(BaseModel):
    name: str = Field(default="", max_length=120)
    email: str = Field(min_length=5, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=6, max_length=100)
    can_control: bool = False


def _owner_only(user: User) -> User:
    if user.role != "owner" or user.parent_id:
        raise HTTPException(403, "Only the account owner can manage family logins")
    return user


@router.get("/family")
def list_family(user: User = Depends(current_user), db: Session = Depends(get_db)):
    _owner_only(user)
    rows = db.scalars(select(User).where(User.parent_id == user.id).order_by(User.id)).all()
    return [{"id": u.id, "name": u.name, "email": u.email, "can_control": bool(u.can_control), "is_active": u.is_active} for u in rows]


@router.post("/family", status_code=201)
def add_family(body: FamilyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _owner_only(user)
    if db.scalars(select(User).where(User.email == body.email.lower())).first():
        raise HTTPException(409, "This email already has an account")
    if len(db.scalars(select(User.id).where(User.parent_id == user.id)).all()) >= 6:
        raise HTTPException(400, "Up to 6 family logins")
    member = User(email=body.email.lower(), password_hash=hash_secret(body.password), name=body.name, role="owner",
                  created_by_id=user.id, parent_id=user.id, can_control=body.can_control)
    db.add(member)
    db.commit()
    return {"id": member.id}


class FamilyPatch(BaseModel):
    can_control: bool | None = None
    is_active: bool | None = None


@router.patch("/family/{member_id}")
def edit_family(member_id: int, body: FamilyPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _owner_only(user)
    m = db.get(User, member_id)
    if m is None or m.parent_id != user.id:
        raise HTTPException(404, "Family login not found")
    if body.can_control is not None:
        m.can_control = body.can_control
    if body.is_active is not None:
        m.is_active = body.is_active
    db.commit()
    return {"ok": True}


@router.delete("/family/{member_id}", status_code=204)
def remove_family(member_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _owner_only(user)
    m = db.get(User, member_id)
    if m is None or m.parent_id != user.id:
        raise HTTPException(404, "Family login not found")
    db.delete(m)
    db.commit()


# ---------- map and installation record (staff) ----------

@router.get("/map")
def site_map(user: User = Depends(require_roles(*STAFF)), db: Session = Depends(get_db)):
    from ..deps import visible_devices_query
    from .. import config
    now = utcnow()
    sites = []
    for dev in db.scalars(visible_devices_query(user).where(Device.kind == "motor").order_by(Device.id)):
        owner = db.get(User, dev.owner_id) if dev.owner_id else None
        c = insights.coords_for(dev, owner)
        seen = as_aware(dev.last_seen)
        n_alerts = len(db.scalars(select(Alert.id).where(Alert.controller_id == dev.device_id, Alert.cleared_at.is_(None))).all())
        sites.append({
            "controller_id": dev.device_id, "owner_id": dev.owner_id, "owner": (owner.name or owner.email) if owner else "",
            "location": dev.location or (owner.address if owner else ""), "lat": c[0] if c else None, "lon": c[1] if c else None,
            "online": bool(seen and (now - seen).total_seconds() < config.OFFLINE_AFTER_SECONDS), "alerts": n_alerts,
            "last_seen": dev.last_seen,
            # for the info card shown when a dot is clicked
            "phone": (owner.phone or "") if owner else "", "email": owner.email if owner else "",
            "address": (owner.address or "") if owner else "",
            "technician": _display_name(db.get(User, dev.technician_id)) if dev.technician_id else "",
            "devices": len(db.scalars(select(Device.id).where(Device.owner_id == dev.owner_id)).all()) if dev.owner_id else 0,
            "installed_at": dev.installed_at,
        })
    return sites


def _display_name(u) -> str:
    return ((u.name or u.email) if u else "")


@router.get("/my-technician")
def my_technician(user: User = Depends(require_roles("owner", admin=False)), db: Session = Depends(get_db)):
    """Who installed and looks after this owner's controllers, so they know whom to call for service."""
    from .. import alerts
    owner_id = user.parent_id or user.id                     # a family member sees the owner's technician
    owner = db.get(User, owner_id)
    ids: list[int] = []
    for dev in db.scalars(select(Device).where(Device.owner_id == owner_id, Device.kind == "motor").order_by(Device.id)):
        if dev.technician_id and dev.technician_id not in ids:
            ids.append(dev.technician_id)
    if not ids and owner and owner.created_by_id:
        ids.append(owner.created_by_id)
    out = []
    for tid in ids:
        t = db.get(User, tid)
        if t is None or t.role != "technician" or not t.is_active:
            continue
        intl = alerts.phone_e164(t.phone or "")
        out.append({"name": t.name or t.email, "phone": t.phone or "", "whatsapp": intl.lstrip("+"), "email": t.email, "photo": t.photo})
    return out


@router.get("/devices/{device_id}/record")
def installation_record(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everything about one installation, for the printable record."""
    dev = get_visible_controller(db, user, device_id.upper())
    owner = db.get(User, dev.owner_id) if dev.owner_id else None
    tech = db.get(User, dev.technician_id) if dev.technician_id else None
    if tech is None and user.role == "technician":
        tech = user                       # nobody recorded as the installer: the technician printing it is
    sensors = db.scalars(select(Device).where(Device.kind == "sensor", Device.motor_ctrl_id == dev.device_id).order_by(Device.id)).all()
    s = dev.settings or {}
    pos = insights.coords_for(dev, owner)
    return {
        "generated_at": utcnow(),
        "owner": {"name": owner.name, "email": owner.email, "phone": owner.phone, "address": owner.address} if owner else None,
        "technician": {"name": tech.name, "email": tech.email, "phone": tech.phone} if tech else None,
        "controller": {"device_id": dev.device_id, "location": dev.location, "fw": dev.fw_version, "installed_at": dev.installed_at,
                       "lat": pos[0] if pos else None, "lon": pos[1] if pos else None, "place": s.get("place") or "",
                       "programmed_at": dev.programmed_at, "network_id": dev.network_id,
                       "motor_type": s.get("motor_type", "direct"), "motor_hp": s.get("motor_hp"),
                       "levels": {k: s.get(k) for k in ("low", "high", "gmin", "maxrun", "minoff")}},
        "sensors": [{"device_id": x.device_id, "tank_type": x.tank_type, "label": (x.settings or {}).get("label", ""),
                     "height_cm": (x.settings or {}).get("height_cm"), "offset_cm": (x.settings or {}).get("offset_cm"),
                     "capacity_l": (x.settings or {}).get("capacity_l"), "fw": x.fw_version} for x in sensors],
    }
