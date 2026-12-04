"""Admin: the pages that run the whole service. Only the Admin login can use these.

Dashboard numbers and "needs attention", every account of every role, devices, requests, alerts, firmware, reports,
the audit log, system health and backups, settings and announcements, hardware stock, and a read-only
"view as this user". Everything that changes something is written to the audit log (see audit.py).
"""
import platform
import re
import shutil
import sqlite3
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import alerts, audit, config, insights, mqtt_bridge
from ..db import engine, get_db
from ..deps import Page, page_params, paginate, require_roles, revoke_sessions
from ..models import (ROLES, Alert, Announcement, AppSetting, AuditEvent, Command, Device, DeviceEvent, Enquiry,
                      FirmwareBuild, FirmwareTemplate, Issue, LoginSession, MotorEvent, PasswordReset, Reading,
                      Schedule, User, utcnow)
from ..security import VIEW_AS_MINUTES, create_view_token, hash_secret
from .analytics import LOCAL_TZ, _months_back, _online
from .devices import as_aware

router = APIRouter(prefix="/admin", tags=["admin"])
AdminUser = Depends(require_roles("admin"))
STARTED_AT = utcnow()
STAFF_ROLES = ("admin", "developer", "technician", "supporter")
OTA_MOVING = ("sent", "ota_sent", "received", "downloading")

DEFAULT_SETTINGS = {
    # The three numbers on the home page. Until the admin saves them, the home page shows its built-in sample figures.
    "figures": {"sample": True, "installations_auto": True, "installations": 0, "water_million_litres": 0.0, "energy_kwh": 0},
    # Used only for the estimates in Reports (water pumped, electricity used) from the motor's running hours.
    "pump": {"power_kw": 0.75, "flow_lph": 1500},
    # The footer of the home page: how to reach the company. The admin can change all of it in Settings.
    "contact": {"phone": "+91 7337647372", "whatsapp": "", "email": "aiota.connect@gmail.com",
                "address": "#102, 2nd cross, above Axis Bank,\nNavanagar, Hubballi – 580025,\nKarnataka, India",
                "hours": "Monday – Saturday, 9:00 AM – 6:00 PM", "notify_enquiries": True},
}


# ---------- small helpers ----------

def _name(u: User | None) -> str:
    return (u.name or u.email) if u else ""


def _hours(a, b) -> float | None:
    a, b = as_aware(a), as_aware(b)
    return round((b - a).total_seconds() / 3600, 1) if a and b else None


def _ago_text(h: float | None) -> str:
    if h is None:
        return ""
    if h < 1:
        return f"{max(1, round(h * 60))} min"
    if h < 48:
        return f"{round(h)} h"
    return f"{round(h / 24)} days"


def _latest_versions(db: Session) -> dict:
    """The firmware version each device type should run: the active version in the firmware library."""
    out = {}
    for t in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.is_active.is_(True))):
        out[t.kind] = t.version
    return out


def _local_day(dt) -> str:
    return as_aware(dt).astimezone(LOCAL_TZ).date().isoformat()


def _local_month(dt) -> str:
    return as_aware(dt).astimezone(LOCAL_TZ).strftime("%Y-%m")


def get_settings(db: Session) -> dict:
    out = {k: dict(v) for k, v in DEFAULT_SETTINGS.items()}
    for row in db.scalars(select(AppSetting)):
        if row.key in out and isinstance(row.value, dict):
            out[row.key].update(row.value)
    return out


def _target(db: Session, user_id: int) -> User:
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "User not found")
    return u


# ---------- dashboard ----------

@router.get("/overview")
def overview(_admin: User = AdminUser, db: Session = Depends(get_db)):
    """The dashboard: headline numbers, what needs attention now, and the last two weeks / year as series."""
    now = utcnow()
    users = db.scalars(select(User)).all()
    by_id = {u.id: u for u in users}
    devices = db.scalars(select(Device)).all()
    ctrls = [d for d in devices if d.kind == "motor"]
    installed = [d for d in ctrls if d.owner_id]
    issues = db.scalars(select(Issue)).all()
    open_issues = [i for i in issues if i.status != "resolved"]
    active_alerts = db.scalars(select(Alert).where(Alert.cleared_at.is_(None))).all()
    month_ago = now - timedelta(days=30)
    resolved_30 = [i for i in issues if i.resolved_at and as_aware(i.resolved_at) >= month_ago]
    took = [h for h in (_hours(i.created_at, i.resolved_at) for i in resolved_30) if h is not None]
    latest = _latest_versions(db)
    with_fw = [d for d in devices if d.fw_version and latest.get(d.kind)]
    active_logins = db.scalar(select(func.count(func.distinct(LoginSession.user_id))).where(
        LoginSession.revoked.is_(False), LoginSession.last_used_at >= now - timedelta(days=1)))

    kpis = {
        "sites": len({d.owner_id for d in installed}),
        "owners": sum(1 for u in users if u.role == "owner" and not u.parent_id),
        "controllers": {"installed": len(installed), "online": sum(1 for d in installed if _online(d, now)),
                        "in_stock": sum(1 for d in ctrls if not d.owner_id)},
        "sensors": sum(1 for d in devices if d.kind == "sensor"),
        "requests": {"open": len(open_issues), "escalated": sum(1 for i in open_issues if i.status == "escalated"),
                     "resolved_30d": len(resolved_30),
                     "avg_resolve_hours": round(sum(took) / len(took), 1) if took else None},
        "alerts": {"active": len(active_alerts), "critical": sum(1 for a in active_alerts if a.level == "critical")},
        "firmware": {"up_to_date": sum(1 for d in with_fw if d.fw_version == latest[d.kind]), "known": len(with_fw),
                     "latest": latest},
        "users": {r: sum(1 for u in users if u.role == r and u.is_active) for r in ROLES},
        "active_logins_24h": active_logins or 0,
    }

    # What needs attention now, most serious first
    attention = []
    for d in installed:
        if _online(d, now):
            continue
        h = _hours(d.last_seen, now)
        if h is not None and h < 1:
            continue
        attention.append({"level": "critical" if h is None or h >= 24 else "warning", "kind": "offline",
                          "text": f"{d.device_id} offline" + (f" for {_ago_text(h)}" if h is not None else ", never reported"),
                          "sub": _name(by_id.get(d.owner_id)), "type": "device", "id": d.device_id, "hours": h})
    for a in active_alerts:
        if a.level != "critical" or a.kind == "controller_offline":
            continue
        dev = next((d for d in ctrls if d.device_id == a.controller_id), None)
        attention.append({"level": "critical", "kind": "alert",
                          "text": f"{alerts.KINDS.get(a.kind, ('', a.kind, ''))[1]} on {a.controller_id}",
                          "sub": _name(by_id.get(dev.owner_id)) if dev else "", "type": "device", "id": a.controller_id,
                          "hours": _hours(a.started_at, now)})
    for i in open_issues:
        h = _hours(i.escalated_at or i.created_at, now) or 0
        if i.status == "escalated" and h >= 48:
            attention.append({"level": "critical", "kind": "request", "text": f"Request #{i.id} escalated {_ago_text(h)} ago",
                              "sub": i.title, "type": "request", "id": i.id, "hours": h})
        elif i.status in ("open", "in_progress") and h >= 72:
            attention.append({"level": "warning", "kind": "request", "text": f"Request #{i.id} waiting {_ago_text(h)}",
                              "sub": i.title, "type": "request", "id": i.id, "hours": h})
    for d in installed:
        st = insights.service_state(db, d, now)
        if st.get("due"):
            attention.append({"level": "warning", "kind": "service", "text": f"Service due: {d.device_id}",
                              "sub": st.get("why", ""), "type": "device", "id": d.device_id, "hours": None})
    for a in db.scalars(select(Alert).where(Alert.started_at >= now - timedelta(days=1))):
        failed = [ch for ch, res in (a.sent or {}).items() if str(res).startswith("failed")]
        if failed:
            attention.append({"level": "warning", "kind": "delivery",
                              "text": f"Alert message failed ({', '.join(failed)}) for {a.controller_id}",
                              "sub": str((a.sent or {}).get(failed[0], ""))[:120], "type": "alerts", "id": a.id, "hours": None})
    for b in db.scalars(select(FirmwareBuild).where(FirmwareBuild.updated_at >= now - timedelta(days=7))):
        stuck = b.ota_step in OTA_MOVING and _hours(b.updated_at, now) and _hours(b.updated_at, now) >= 0.5
        bad = b.ota_step in ("failed", "rolled_back") or b.status in ("rolled_back", "upload_failed")
        if stuck or bad:
            attention.append({"level": "warning", "kind": "firmware",
                              "text": f"Update {'stuck' if stuck else 'failed'} on {b.device_id}",
                              "sub": f"Version {b.fw_version} · {b.ota_step or b.status}", "type": "firmware", "id": b.id,
                              "hours": _hours(b.updated_at, now)})
    for q in db.scalars(select(Enquiry).where(Enquiry.status == "new").order_by(Enquiry.id)):
        h = _hours(q.created_at, now)
        attention.append({"level": "critical" if h is not None and h >= 48 else "warning", "kind": "enquiry",
                          "text": f"Enquiry from {q.name} waiting {_ago_text(h)}", "sub": q.message[:100],
                          "type": "enquiry", "id": q.id, "hours": h})
    attention.sort(key=lambda x: (x["level"] != "critical", -(x["hours"] or 0)))

    # Series for the charts
    days = [(now.astimezone(LOCAL_TZ) - timedelta(days=13 - k)).date().isoformat() for k in range(14)]
    opened, closed = Counter(), Counter()
    for i in issues:
        opened[_local_day(i.created_at)] += 1
        if i.resolved_at:
            closed[_local_day(i.resolved_at)] += 1
    alert_days = defaultdict(lambda: {"critical": 0, "warning": 0})
    for a in db.scalars(select(Alert).where(Alert.started_at >= now - timedelta(days=15))):
        alert_days[_local_day(a.started_at)][a.level if a.level in ("critical", "warning") else "warning"] += 1
    months = _months_back(now.astimezone(LOCAL_TZ), 12)
    installs = Counter(_local_month(d.installed_at) for d in installed if d.installed_at)
    return {
        "kpis": kpis,
        "attention": attention[:40],
        "attention_total": len(attention),
        "series": {
            "requests_per_day": [{"date": d, "opened": opened.get(d, 0), "resolved": closed.get(d, 0)} for d in days],
            "alerts_per_day": [{"date": d, **alert_days[d]} for d in days],
            "installs_per_month": [{"month": m, "count": installs.get(m, 0)} for m in months],
        },
        "generated_at": now,
    }


@router.get("/trend")
def trend(kind: str, days: int | None = None, start: str | None = None, end: str | None = None,
          _admin: User = AdminUser, db: Session = Depends(get_db)):
    """One dashboard chart for a chosen period: the last `days` days, a `start`..`end` date range, or everything
    (no days, no start). Up to 62 days is one bar per day; longer is one bar per month."""
    if kind not in ("requests", "alerts", "installs"):
        raise HTTPException(400, "kind must be requests, alerts or installs")
    now = utcnow()
    today = now.astimezone(LOCAL_TZ).date()

    def parse(s):
        try:
            return datetime.strptime(s, "%Y-%m-%d").date()
        except (TypeError, ValueError):
            return None

    issues = db.scalars(select(Issue)).all() if kind == "requests" else []
    alert_rows = db.scalars(select(Alert)).all() if kind == "alerts" else []
    inst_dates = [_local_day(d.installed_at) for d in db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.is_not(None)))
                  if d.installed_at] if kind == "installs" else []

    stamps = ([_local_day(i.created_at) for i in issues] + [_local_day(i.resolved_at) for i in issues if i.resolved_at]
              + [_local_day(a.started_at) for a in alert_rows] + inst_dates)
    lo, hi = parse(start), parse(end) or today
    if lo is None:
        if days:
            lo = today - timedelta(days=max(1, min(days, 1100)) - 1)
        else:                                            # "All": from the first record
            lo = parse(min(stamps)) if stamps else today - timedelta(days=13)
    if lo > hi:
        lo, hi = hi, lo
    if (hi - lo).days > 1100:
        lo = hi - timedelta(days=1100)

    monthly = kind == "installs" or (hi - lo).days > 62
    if monthly:
        buckets, cur = [], lo.replace(day=1)
        while cur <= hi:
            buckets.append(cur.strftime("%Y-%m"))
            cur = (cur.replace(day=28) + timedelta(days=4)).replace(day=1)
        key = lambda s: s[:7]                            # noqa: E731
    else:
        buckets = [(lo + timedelta(days=k)).isoformat() for k in range((hi - lo).days + 1)]
        key = lambda s: s                                # noqa: E731
    inside = set(buckets)

    if kind == "requests":
        opened, closed = Counter(), Counter()
        for i in issues:
            opened[key(_local_day(i.created_at))] += 1
            if i.resolved_at:
                closed[key(_local_day(i.resolved_at))] += 1
        rows = [{"label": b, "opened": opened.get(b, 0), "resolved": closed.get(b, 0)} for b in buckets]
    elif kind == "alerts":
        agg = defaultdict(lambda: {"critical": 0, "warning": 0})
        for a in alert_rows:
            agg[key(_local_day(a.started_at))][a.level if a.level in ("critical", "warning") else "warning"] += 1
        rows = [{"label": b, **agg[b]} for b in buckets]
    else:
        c = Counter(key(s) for s in inst_dates)
        rows = [{"label": b, "count": c.get(b, 0)} for b in buckets]
    return {"bucket": "month" if monthly else "day", "from": lo.isoformat(), "to": hi.isoformat(), "rows": rows,
            "total": sum(sum(v for k, v in r.items() if k != "label") for r in rows if r["label"] in inside)}


# ---------- people (every account of every role) ----------

def _user_row(db: Session, u: User, by_id: dict | None = None) -> dict:
    creator = (by_id or {}).get(u.created_by_id) if by_id is not None else (db.get(User, u.created_by_id) if u.created_by_id else None)
    last = db.scalar(select(func.max(LoginSession.last_used_at)).where(LoginSession.user_id == u.id))
    if u.role == "owner":
        devices = db.scalar(select(func.count()).select_from(Device).where(Device.owner_id == (u.parent_id or u.id)))
        open_req = db.scalar(select(func.count()).select_from(Issue).where(Issue.owner_id == u.id, Issue.status != "resolved"))
    elif u.role == "technician":
        devices = db.scalar(select(func.count()).select_from(Device).where(Device.technician_id == u.id))
        mine = select(User.id).where(User.created_by_id == u.id)
        open_req = db.scalar(select(func.count()).select_from(Issue).where(Issue.owner_id.in_(mine), Issue.status != "resolved"))
    elif u.role == "supporter":
        devices = None
        open_req = db.scalar(select(func.count()).select_from(Issue).where(Issue.status == "escalated"))
    else:
        devices = db.scalar(select(func.count()).select_from(Device).where(Device.programmed_by_id == u.id)) if u.role == "developer" else None
        open_req = None
    return {
        "id": u.id, "email": u.email, "name": u.name, "phone": u.phone, "address": u.address, "role": u.role,
        "is_active": u.is_active, "created_at": u.created_at, "created_by_id": u.created_by_id,
        "created_by": _name(creator), "created_by_role": creator.role if creator else "", "parent_id": u.parent_id,
        "photo": u.photo, "last_active": last, "devices": devices, "open_requests": open_req, "two_step": u.two_step,
    }


@router.get("/users")
def list_users(response: Response, role: str | None = None, q: str | None = None, state: str | None = None,
               page: Page = Depends(page_params(default=50, maximum=500)),
               _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Every account. Filter by role, by active / disabled, or search name, email and phone."""
    query = select(User)
    if role:
        query = query.where(User.role == role)
    if state == "active":
        query = query.where(User.is_active.is_(True))
    elif state == "disabled":
        query = query.where(User.is_active.is_(False))
    if q and q.strip():
        s = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(User.email).like(s), func.lower(User.name).like(s), User.phone.like(s)))
    rows = paginate(db, query.order_by(User.id.desc()), page, response)
    by_id = {u.id: u for u in db.scalars(select(User))}
    return [_user_row(db, u, by_id) for u in rows]


@router.get("/users/{user_id}")
def user_detail(user_id: int, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """One account with its logins, devices, requests and recent history."""
    u = _target(db, user_id)
    now = utcnow()
    sessions = db.scalars(select(LoginSession).where(LoginSession.user_id == u.id).order_by(LoginSession.id.desc()).limit(20)).all()
    if u.role == "owner":
        devs = db.scalars(select(Device).where(Device.owner_id == (u.parent_id or u.id)).order_by(Device.device_id)).all()
        reqs = db.scalars(select(Issue).where(Issue.owner_id == u.id).order_by(Issue.id.desc()).limit(10)).all()
    elif u.role == "technician":
        devs = db.scalars(select(Device).where(Device.technician_id == u.id).order_by(Device.device_id)).all()
        mine = select(User.id).where(User.created_by_id == u.id)
        reqs = db.scalars(select(Issue).where(Issue.owner_id.in_(mine)).order_by(Issue.id.desc()).limit(10)).all()
    elif u.role == "supporter":
        devs = []
        reqs = db.scalars(select(Issue).where(Issue.supporter_id == u.id).order_by(Issue.id.desc()).limit(10)).all()
    else:
        devs = db.scalars(select(Device).where(Device.programmed_by_id == u.id).order_by(Device.id.desc()).limit(50)).all()
        reqs = []
    history = db.scalars(select(AuditEvent).where(or_(AuditEvent.actor_id == u.id,
                                                      (AuditEvent.target_type == "user") & (AuditEvent.target_id == str(u.id))))
                         .order_by(AuditEvent.id.desc()).limit(25)).all()
    created = db.scalars(select(User).where(User.created_by_id == u.id).order_by(User.id.desc())).all()
    return {
        "user": _user_row(db, u),
        "sessions": [{"id": s.id, "created_at": s.created_at, "last_used_at": s.last_used_at, "expires_at": s.expires_at,
                      "active": not s.revoked and as_aware(s.expires_at) > now} for s in sessions],
        "devices": [{"device_id": d.device_id, "kind": d.kind, "online": _online(d, now), "last_seen": d.last_seen,
                     "fw_version": d.fw_version, "location": d.location, "owner_id": d.owner_id} for d in devs],
        "requests": [{"id": i.id, "title": i.title, "status": i.status, "created_at": i.created_at} for i in reqs],
        "history": [_audit_out(e, {}) for e in history],
        "created_accounts": [{"id": c.id, "name": c.name, "email": c.email, "role": c.role, "is_active": c.is_active}
                             for c in created[:50]],
        "created_total": len(created),
        "family": [{"id": c.id, "name": c.name, "email": c.email, "can_control": c.can_control}
                   for c in db.scalars(select(User).where(User.parent_id == u.id))] if u.role == "owner" else [],
    }


class AdminUserIn(BaseModel):
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=6, max_length=200)
    name: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=30)
    address: str = Field(default="", max_length=300)
    role: str
    technician_id: int | None = None       # owners: the technician who looks after them


class AdminUserPatch(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    address: str | None = Field(default=None, max_length=300)
    is_active: bool | None = None
    role: str | None = None
    technician_id: int | None = None
    password: str | None = Field(default=None, min_length=6, max_length=200)
    reset_two_step: bool | None = None     # they lost the phone with the authenticator app: turn two-step login off


def _technician(db: Session, tid: int | None) -> User | None:
    if tid is None:
        return None
    t = db.get(User, tid)
    if t is None or t.role != "technician":
        raise HTTPException(400, "Choose a technician")
    return t


def _other_active_admins(db: Session, user_id: int) -> int:
    return db.scalar(select(func.count()).select_from(User).where(
        User.role == "admin", User.is_active.is_(True), User.id != user_id)) or 0


@router.post("/users", status_code=201)
def create_user(body: AdminUserIn, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """Create an account of any role. An owner gets a technician, who then sees them under My users."""
    email = body.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise HTTPException(400, "Enter a valid email address")
    if body.role not in ROLES:
        raise HTTPException(400, "Unknown role")
    if db.scalars(select(User).where(User.email == email)).first():
        raise HTTPException(409, "This email already has an account")
    tech = _technician(db, body.technician_id) if body.role == "owner" else None
    u = User(email=email, password_hash=hash_secret(body.password), name=body.name.strip(), phone=body.phone.strip(),
             address=body.address.strip(), role=body.role, created_by_id=tech.id if tech else admin.id)
    db.add(u)
    db.commit()
    db.refresh(u)
    audit.note(request, "Created an account", "user", u.id,
               f"{body.role} {email}" + (f", looked after by {_name(tech)}" if tech else ""))
    return _user_row(db, u)


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: AdminUserPatch, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """Change an account: details, role (between staff roles), its technician (owners), enable / disable, password."""
    u = _target(db, user_id)
    changed = []
    for field in ("name", "phone", "address"):
        v = getattr(body, field)
        if v is not None and v.strip() != (getattr(u, field) or ""):
            setattr(u, field, v.strip())
            changed.append(field)
    end_logins = False
    if body.role is not None and body.role != u.role:
        if body.role not in STAFF_ROLES or u.role not in STAFF_ROLES:
            raise HTTPException(400, "Only staff roles (admin, developer, technician, supporter) can be swapped. "
                                     "An owner stays an owner.")
        if u.role == "admin" and _other_active_admins(db, u.id) == 0:
            raise HTTPException(400, "This is the only active admin. Make another admin first.")
        changed.append(f"role {u.role} → {body.role}")
        u.role = body.role
        end_logins = True
    if body.technician_id is not None:
        if u.role != "owner":
            raise HTTPException(400, "Only an owner has a technician")
        tech = _technician(db, body.technician_id)
        if u.created_by_id != tech.id:
            u.created_by_id = tech.id
            changed.append(f"technician → {_name(tech)}")
    if body.is_active is not None and body.is_active != u.is_active:
        if not body.is_active and u.id == admin.id:
            raise HTTPException(400, "You can't disable your own account")
        if not body.is_active and u.role == "admin" and _other_active_admins(db, u.id) == 0:
            raise HTTPException(400, "This is the only active admin")
        u.is_active = body.is_active
        changed.append("enabled" if body.is_active else "disabled")
        end_logins = end_logins or not body.is_active
    if body.password:
        u.password_hash = hash_secret(body.password)
        changed.append("password reset")
        end_logins = True
    if body.reset_two_step and u.two_step:
        u.totp_secret = u.totp_pending = u.totp_on_at = u.totp_last_step = u.recovery_hashes = None
        changed.append("two-step login turned off")
    if end_logins:
        revoke_sessions(db, u.id, keep=getattr(request.state, "session_id", None) if u.id == admin.id else None)
    db.commit()
    db.refresh(u)
    audit.note(request, "Changed an account", "user", u.id, f"{u.email}: " + (", ".join(changed) or "nothing changed"))
    return _user_row(db, u)


def _user_refs(db: Session, user_id: int) -> dict[str, int]:
    """Rows in other tables that still point at this account (devices, requests, commands, builds, other accounts...).
    Login sessions and password codes are not counted: they go with the account."""
    from ..db import Base
    out = {}
    for table in Base.metadata.sorted_tables:
        if table.name in ("login_sessions", "password_resets"):
            continue
        for fk in table.foreign_keys:
            if fk.column.table.name == "users" and fk.column.name == "id":
                n = db.scalar(select(func.count()).select_from(table).where(table.c[fk.parent.name] == user_id)) or 0
                if n and not (table.name == "users" and fk.parent.name == "id"):
                    out[table.name] = out.get(table.name, 0) + n
    return out


@router.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: int, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """Delete an account. An owner: devices go back to stock, requests and schedules are removed, family logins go too.
    Staff: only when nothing in the system points at them any more (otherwise disable them, so history stays readable)."""
    from .devices import release_device
    u = _target(db, user_id)
    if u.id == admin.id:
        raise HTTPException(400, "You can't delete your own account")
    if u.role == "admin" and _other_active_admins(db, u.id) == 0:
        raise HTTPException(400, "This is the only active admin. Make another admin first.")
    label = f"{u.role} {u.email}"
    family = db.scalars(select(User).where(User.parent_id == u.id)).all() if u.role == "owner" else []
    if u.role == "owner":
        for dev in db.scalars(select(Device).where(Device.owner_id == u.id)):
            release_device(db, dev)
        for issue in db.scalars(select(Issue).where(Issue.owner_id == u.id)):
            db.delete(issue)
        for sched in db.scalars(select(Schedule).where(Schedule.created_by_id == u.id)):
            db.delete(sched)
        for cmd in db.scalars(select(Command).where(Command.created_by_id == u.id)):
            cmd.created_by_id = admin.id
        for f in family:
            for s in db.scalars(select(LoginSession).where(LoginSession.user_id == f.id)):
                db.delete(s)
            db.delete(f)
        db.flush()
    refs = _user_refs(db, u.id)
    if refs:
        db.rollback()
        raise HTTPException(409, "This account can't be deleted because it has history: "
                                 + ", ".join(f"{n} in {t.replace('_', ' ')}" for t, n in refs.items())
                                 + ". Disable it instead; nothing is lost.")
    for s in db.scalars(select(LoginSession).where(LoginSession.user_id == u.id)):
        db.delete(s)
    for p in db.scalars(select(PasswordReset).where(PasswordReset.user_id == u.id)):
        db.delete(p)
    db.delete(u)
    db.commit()
    audit.note(request, "Deleted an account", "user", user_id, label + (f" and {len(family)} family login(s)" if family else ""))


@router.post("/users/{user_id}/signout")
def sign_out(user_id: int, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """End every login of this account (all phones and computers). They log in again with their password."""
    u = _target(db, user_id)
    keep = getattr(request.state, "session_id", None) if u.id == admin.id else None
    n = sum(1 for s in db.scalars(select(LoginSession).where(LoginSession.user_id == u.id, LoginSession.revoked.is_(False)))
            if s.id != keep)
    revoke_sessions(db, u.id, keep=keep)
    db.commit()
    audit.note(request, "Signed out an account everywhere", "user", u.id, f"{u.email}: {n} login(s) ended")
    return {"ended": n}


@router.post("/users/{user_id}/view-as")
def view_as(user_id: int, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """A read-only token to open this user's own pages in a new tab, to see exactly what they see. Nothing can be
    changed with it; it ends after VIEW_AS_MINUTES or when the admin logs out."""
    u = _target(db, user_id)
    if u.role == "admin":
        raise HTTPException(400, "Admins can't be viewed this way")
    if not u.is_active:
        raise HTTPException(400, "This account is disabled")
    token = create_view_token(u.id, u.role, admin.id, request.state.session_id)
    audit.note(request, "Opened a read-only view as a user", "user", u.id, f"{u.role} {u.email}")
    return {"token": token, "role": u.role, "minutes": VIEW_AS_MINUTES}


# ---------- devices ----------

def _device_row(d: Device, by_id: dict, latest: dict, now, alert_counts: Counter) -> dict:
    owner, tech = by_id.get(d.owner_id), by_id.get(d.technician_id)
    want = latest.get(d.kind)
    return {
        "device_id": d.device_id, "kind": d.kind, "tank_type": d.tank_type, "motor_ctrl_id": d.motor_ctrl_id,
        "owner_id": d.owner_id, "owner": _name(owner), "technician_id": d.technician_id, "technician": _name(tech),
        "location": d.location or (owner.address if owner else ""), "online": _online(d, now), "last_seen": d.last_seen,
        "fw_version": d.fw_version, "latest": want or "", "behind": bool(want and d.fw_version and d.fw_version != want),
        "installed_at": d.installed_at, "programmed_at": d.programmed_at, "alerts": alert_counts.get(d.device_id, 0),
    }


@router.get("/devices")
def list_devices(response: Response, kind: str | None = None, state: str | None = None, q: str | None = None,
                 technician_id: int | None = None, behind: bool = False,
                 page: Page = Depends(page_params(default=50, maximum=500)),
                 _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Every controller and sensor. state = online / offline (installed and not reporting) / stock (no owner yet)."""
    now = utcnow()
    by_id = {u.id: u for u in db.scalars(select(User))}
    latest = _latest_versions(db)
    alert_counts = Counter(db.scalars(select(Alert.controller_id).where(Alert.cleared_at.is_(None))).all())
    rows = [_device_row(d, by_id, latest, now, alert_counts) for d in db.scalars(select(Device).order_by(Device.device_id))]
    if kind:
        rows = [r for r in rows if r["kind"] == kind]
    if state == "online":
        rows = [r for r in rows if r["online"]]
    elif state == "offline":
        rows = [r for r in rows if r["owner_id"] and not r["online"]]
    elif state == "stock":
        rows = [r for r in rows if not r["owner_id"]]
    if technician_id:
        rows = [r for r in rows if r["technician_id"] == technician_id]
    if behind:
        rows = [r for r in rows if r["behind"]]
    if q and q.strip():
        s = q.strip().lower()
        rows = [r for r in rows if s in f"{r['device_id']} {r['owner']} {r['technician']} {r['location']}".lower()]
    response.headers["X-Total-Count"] = str(len(rows))
    return rows[page.offset: page.offset + page.limit]


class DevicePatch(BaseModel):
    technician_id: int | None = None


@router.patch("/devices/{device_id}")
def update_device(device_id: str, body: DevicePatch, request: Request, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Hand a device to another technician (for example when someone leaves)."""
    d = db.scalars(select(Device).where(Device.device_id == device_id.upper())).first()
    if d is None:
        raise HTTPException(404, "Device not found")
    tech = _technician(db, body.technician_id)
    d.technician_id = tech.id if tech else None
    db.commit()
    audit.note(request, "Gave a device to another technician", "device", d.device_id, f"→ {_name(tech) or 'nobody'}")
    return {"ok": True}


# ---------- requests ----------

@router.get("/requests")
def list_requests(response: Response, status: str | None = None, q: str | None = None,
                  page: Page = Depends(page_params(default=50, maximum=500)),
                  _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Every help request, newest first, with who has it and how long it has waited."""
    now = utcnow()
    by_id = {u.id: u for u in db.scalars(select(User))}
    query = select(Issue)
    if status == "active":
        query = query.where(Issue.status != "resolved")
    elif status:
        query = query.where(Issue.status == status)
    if q and q.strip():
        s = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(Issue.title).like(s), func.lower(Issue.description).like(s),
                                func.lower(func.coalesce(Issue.controller_id, "")).like(s)))
    out = []
    for i in paginate(db, query.order_by(Issue.id.desc()), page, response):
        out.append({
            "id": i.id, "title": i.title, "description": i.description, "status": i.status, "controller_id": i.controller_id,
            "owner_id": i.owner_id, "owner": _name(by_id.get(i.owner_id)),
            "technician_id": i.technician_id, "technician": _name(by_id.get(i.technician_id)),
            "supporter_id": i.supporter_id, "supporter": _name(by_id.get(i.supporter_id)),
            "raised_by_role": i.raised_by_role, "created_at": i.created_at, "updated_at": i.updated_at,
            "escalated_at": i.escalated_at, "resolved_at": i.resolved_at,
            "waiting_hours": None if i.status == "resolved" else _hours(i.escalated_at or i.created_at, now),
            "took_hours": _hours(i.created_at, i.resolved_at) if i.resolved_at else None,
            "notes": [{"id": n.id, "author_role": n.author_role, "author": _name(by_id.get(n.author_id)), "text": n.text,
                       "created_at": n.created_at} for n in i.notes],
        })
    return out


class RequestPatch(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(open|in_progress|escalated|resolved)$")
    technician_id: int | None = None
    supporter_id: int | None = None


@router.patch("/requests/{issue_id}")
def update_request(issue_id: int, body: RequestPatch, request: Request, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Give a request to another technician or supporter, or change its status."""
    i = db.get(Issue, issue_id)
    if i is None:
        raise HTTPException(404, "Request not found")
    changed = []
    if body.technician_id is not None:
        t = _technician(db, body.technician_id)
        i.technician_id = t.id
        changed.append(f"technician → {_name(t)}")
    if body.supporter_id is not None:
        s = db.get(User, body.supporter_id)
        if s is None or s.role != "supporter":
            raise HTTPException(400, "Choose a supporter")
        i.supporter_id = s.id
        changed.append(f"supporter → {_name(s)}")
    if body.status and body.status != i.status:
        i.status = body.status
        if body.status == "escalated" and i.escalated_at is None:
            i.escalated_at = utcnow()
        i.resolved_at = utcnow() if body.status == "resolved" else None
        changed.append(f"status → {body.status}")
    i.updated_at = utcnow()
    db.commit()
    audit.note(request, "Changed a request", "request", i.id, ", ".join(changed) or "nothing changed")
    return {"ok": True}


# ---------- alerts ----------

@router.get("/alerts")
def list_alerts(response: Response, active: bool = False, level: str | None = None, kind: str | None = None,
                days: int = 30, failed: bool = False, page: Page = Depends(page_params(default=100, maximum=500)),
                _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Alerts of every site, newest first, with whether each message reached the owner."""
    by_id = {u.id: u for u in db.scalars(select(User))}
    query = select(Alert)
    if active:
        query = query.where(Alert.cleared_at.is_(None))
    else:
        query = query.where(Alert.started_at >= utcnow() - timedelta(days=min(max(days, 1), 365)))
    if level:
        query = query.where(Alert.level == level)
    if kind:
        query = query.where(Alert.kind == kind)
    rows = db.scalars(query.order_by(Alert.started_at.desc())).all()
    if failed:
        rows = [a for a in rows if any(str(v).startswith("failed") for v in (a.sent or {}).values())]
    response.headers["X-Total-Count"] = str(len(rows))
    out = []
    for a in rows[page.offset: page.offset + page.limit]:
        sent = a.sent or {}
        out.append({"id": a.id, "controller_id": a.controller_id, "owner_id": a.owner_id, "owner": _name(by_id.get(a.owner_id)),
                    "kind": a.kind, "title": alerts.KINDS.get(a.kind, ("", a.kind, ""))[1], "level": a.level, "text": a.text,
                    "subject": a.subject, "started_at": a.started_at, "cleared_at": a.cleared_at, "active": a.cleared_at is None,
                    "sent": sent, "delivery_failed": any(str(v).startswith("failed") for v in sent.values())})
    return out


@router.get("/alerts/summary")
def alerts_summary(days: int = 30, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Counts by kind for the period, failed messages, and which channels (email, SMS ...) are set up."""
    since = utcnow() - timedelta(days=min(max(days, 1), 365))
    rows = db.scalars(select(Alert).where(Alert.started_at >= since)).all()
    kinds = Counter(a.kind for a in rows)
    return {
        "by_kind": [{"kind": k, "title": alerts.KINDS.get(k, ("", k, ""))[1], "count": c} for k, c in kinds.most_common()],
        "active": db.scalar(select(func.count()).select_from(Alert).where(Alert.cleared_at.is_(None))) or 0,
        "failed_messages": sum(1 for a in rows if any(str(v).startswith("failed") for v in (a.sent or {}).values())),
        "total": len(rows),
        "channels": alerts.channel_status(),
        "sms_provider": config.SMS_PROVIDER,
    }


# ---------- firmware ----------

@router.get("/firmware")
def firmware_overview(_admin: User = AdminUser, db: Session = Depends(get_db)):
    """Which version each device runs against the current one, devices still to update, and recent builds."""
    now = utcnow()
    by_id = {u.id: u for u in db.scalars(select(User))}
    current = {t.kind: t for t in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.is_active.is_(True)))}
    devices = db.scalars(select(Device)).all()
    versions = Counter((d.kind, d.fw_version or "unknown") for d in devices)
    behind = [d for d in devices if d.fw_version and d.kind in current and d.fw_version != current[d.kind].version]
    builds = db.scalars(select(FirmwareBuild).order_by(FirmwareBuild.updated_at.desc()).limit(30)).all()
    return {
        "current": {k: {"version": t.version, "notes": t.notes, "since": t.created_at} for k, t in current.items()},
        "versions": [{"kind": k, "version": v, "count": c, "current": bool(current.get(k) and current[k].version == v)}
                     for (k, v), c in sorted(versions.items())],
        "behind_total": len(behind),
        "behind": [{"device_id": d.device_id, "kind": d.kind, "fw_version": d.fw_version, "owner": _name(by_id.get(d.owner_id)),
                    "online": _online(d, now)} for d in behind[:100]],
        "builds": [{"id": b.id, "device_id": b.device_id, "kind": b.kind, "fw_version": b.fw_version, "status": b.status,
                    "ota_step": b.ota_step, "by": _name(by_id.get(b.created_by_id)), "updated_at": b.updated_at,
                    "problem": (b.ota_step in OTA_MOVING and (_hours(b.updated_at, now) or 0) >= 0.5)
                    or b.ota_step in ("failed", "rolled_back") or b.status in ("rolled_back", "upload_failed", "compile_failed")}
                   for b in builds],
    }


# ---------- reports ----------

def _motor_hours_by_month(db: Session, since, now) -> dict[str, float]:
    """Hours the motors ran, per month, from the ON / OFF events."""
    out: dict[str, float] = defaultdict(float)
    per_ctrl: dict[str, list] = defaultdict(list)
    for e in db.scalars(select(MotorEvent).where(MotorEvent.ts >= since).order_by(MotorEvent.ts)):
        per_ctrl[e.controller_id].append(e)
    for events in per_ctrl.values():
        on_at = None
        for e in events:
            if e.motor_on and on_at is None:
                on_at = as_aware(e.ts)
            elif not e.motor_on and on_at is not None:
                out[_local_month(on_at)] += (as_aware(e.ts) - on_at).total_seconds() / 3600
                on_at = None
        if on_at is not None:
            out[_local_month(on_at)] += min((now - on_at).total_seconds() / 3600, 24)
    return out


@router.get("/reports")
def reports(months: int = 12, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Month by month: installations, requests, alerts, motor hours and the estimated water and electricity.
    Per technician: installations, owners and how quickly their requests were solved."""
    months = min(max(months, 1), 36)
    now = utcnow()
    keys = _months_back(now.astimezone(LOCAL_TZ), months)
    since = now - timedelta(days=31 * months)
    pump = get_settings(db)["pump"]
    users = db.scalars(select(User)).all()
    ctrls = db.scalars(select(Device).where(Device.kind == "motor")).all()
    issues = db.scalars(select(Issue)).all()
    alert_rows = db.scalars(select(Alert).where(Alert.started_at >= since)).all()
    hours = _motor_hours_by_month(db, since, now)

    rows = {k: {"month": k, "installations": 0, "requests_opened": 0, "requests_resolved": 0, "resolve_hours": [],
                "alerts_critical": 0, "alerts_warning": 0} for k in keys}
    for d in ctrls:
        if d.installed_at and _local_month(d.installed_at) in rows:
            rows[_local_month(d.installed_at)]["installations"] += 1
    for i in issues:
        if _local_month(i.created_at) in rows:
            rows[_local_month(i.created_at)]["requests_opened"] += 1
        if i.resolved_at and _local_month(i.resolved_at) in rows:
            r = rows[_local_month(i.resolved_at)]
            r["requests_resolved"] += 1
            h = _hours(i.created_at, i.resolved_at)
            if h is not None:
                r["resolve_hours"].append(h)
    for a in alert_rows:
        k = _local_month(a.started_at)
        if k in rows:
            rows[k]["alerts_critical" if a.level == "critical" else "alerts_warning"] += 1
    monthly = []
    for k in keys:
        r = rows[k]
        h = round(hours.get(k, 0.0), 1)
        rh = r.pop("resolve_hours")
        monthly.append({**r, "avg_resolve_hours": round(sum(rh) / len(rh), 1) if rh else None, "motor_hours": h,
                        "water_kl": round(h * float(pump["flow_lph"]) / 1000, 1),
                        "energy_kwh": round(h * float(pump["power_kw"]), 1)})

    techs = [u for u in users if u.role == "technician"]
    per_tech = []
    for t in techs:
        owners = [u.id for u in users if u.role == "owner" and u.created_by_id == t.id]
        theirs = [i for i in issues if i.owner_id in owners]
        took = [h for h in (_hours(i.created_at, i.resolved_at) for i in theirs if i.resolved_at) if h is not None]
        per_tech.append({
            "technician_id": t.id, "technician": _name(t), "active": t.is_active, "owners": len(owners),
            "installations": sum(1 for d in ctrls if d.technician_id == t.id and d.installed_at and as_aware(d.installed_at) >= since),
            "open_requests": sum(1 for i in theirs if i.status != "resolved"),
            "escalated": sum(1 for i in theirs if i.escalated_at and as_aware(i.escalated_at) >= since),
            "avg_resolve_hours": round(sum(took) / len(took), 1) if took else None,
        })
    per_tech.sort(key=lambda r: -r["installations"])
    totals = {k: sum(m[k] for m in monthly) for k in ("installations", "requests_opened", "requests_resolved",
                                                       "alerts_critical", "alerts_warning", "motor_hours", "water_kl", "energy_kwh")}
    totals = {k: round(v, 1) if isinstance(v, float) else v for k, v in totals.items()}
    return {"months": monthly, "per_technician": per_tech, "totals": totals, "pump": pump}


# ---------- control room (a big screen in the office) ----------

def _level(dev: Device, kind: str) -> float | None:
    for s in (dev.status or {}).get("sensors") or []:
        if s.get("type") == kind and s.get("level") is not None and float(s["level"]) >= 0 and not int(s.get("flags") or 0) & 1:
            return round(float(s["level"]), 1)
    return None


def _today(db: Session, dev: Device, now, pump: dict) -> dict:
    """Minutes the motor ran today (India time), litres pumped and units of electricity (measured or estimated)."""
    from .stats import _motor_minutes
    day = insights.ist_day_start(now)
    events = db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= day - timedelta(days=1))
                        .order_by(MotorEvent.ts)).all()
    minutes, starts = _motor_minutes(events, day, now)
    caps = insights.capacities(db, dev.device_id)
    tank = next(iter(caps), None)
    litres = None
    if tank and minutes:
        readings = db.scalars(select(Reading).where(Reading.controller_id == dev.device_id, Reading.sensor_id == tank,
                                                    Reading.ts >= day - timedelta(hours=2)).order_by(Reading.ts)).all()
        _, litres = insights.litres_filled(insights._runs(events, day, now), readings, caps[tank], day)
    if litres is None:
        litres = minutes / 60 * float(pump["flow_lph"])
    hp = insights.site_settings(dev)["motor_hp"]
    kw = hp * insights.KW_PER_HP if hp else float(pump["power_kw"])
    return {"minutes": minutes, "starts": starts, "litres": litres, "kwh": kw * minutes / 60}


@router.get("/live")
def control_room(_admin: User = AdminUser, db: Session = Depends(get_db)):
    """Everything the control-room screen shows, refreshed every few seconds: each site now, today's totals,
    sites that need a look soon (pump getting slow, tank running out) and the latest happenings."""
    from .. import smart
    now = utcnow()
    pump = get_settings(db)["pump"]
    ctrls = db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None)).order_by(Device.id)).all()
    owners = {u.id: u for u in db.scalars(select(User).where(User.id.in_({d.owner_id for d in ctrls})))} if ctrls else {}
    active = db.scalars(select(Alert).where(Alert.cleared_at.is_(None))).all()
    per_ctrl: dict[str, list[Alert]] = defaultdict(list)
    for a in active:
        per_ctrl[a.controller_id].append(a)
    sites, watch = [], []
    totals = {"sites": len(ctrls), "online": 0, "running": 0, "litres_today": 0.0, "kwh_today": 0.0, "minutes_today": 0.0,
              "alerts": len(active), "critical": sum(1 for a in active if a.level == "critical")}
    for d in ctrls:
        owner = owners.get(d.owner_id)
        online = _online(d, now)
        motor = (d.status or {}).get("motor") or {}
        running = bool(online and motor.get("on"))
        c = insights.coords_for(d, owner)
        today = _today(db, d, now, pump)
        try:
            f = smart.forecast(db, d, now)
            p = smart.pump_health(db, d, now)
        except Exception:  # noqa: BLE001 - one site's odd data must not blank the whole screen
            f, p = {}, {}
        alerts_here = per_ctrl.get(d.device_id, [])
        site = {
            "controller_id": d.device_id, "owner_id": d.owner_id, "owner": _name(owner),
            "location": d.location or (owner.address if owner else ""),
            "lat": c[0] if c else None, "lon": c[1] if c else None, "online": online, "running": running,
            "last_seen": d.last_seen, "overhead": _level(d, "O"), "ground": _level(d, "G"),
            "alerts": len(alerts_here), "critical": any(a.level == "critical" for a in alerts_here),
            "alert_titles": [alerts.KINDS.get(a.kind, ("", a.kind, ""))[1] for a in alerts_here][:3],
            "fw": d.fw_version, "pump_status": p.get("status"), "pump_score": p.get("score"),
            "forecast": {k: f.get(k) for k in ("state", "low_at", "empty_at", "full_at", "auto_start", "lasts_h")} if f else None,
            "today": {k: round(v, 1) for k, v in today.items()},
        }
        sites.append(site)
        totals["online"] += online
        totals["running"] += running
        totals["litres_today"] += today["litres"]
        totals["kwh_today"] += today["kwh"]
        totals["minutes_today"] += today["minutes"]
        who = site["owner"] or d.device_id
        if p.get("status") in ("check", "watch"):
            watch.append({"controller_id": d.device_id, "owner": who, "level": "critical" if p["status"] == "check" else "warning",
                          "text": f"Pump health {p['score']}/100", "owner_id": d.owner_id})
        if f and f.get("empty_at") and not f.get("auto_start"):
            h = _hours(now, datetime.fromisoformat(f["empty_at"]))
            if h is not None and h <= 6:
                watch.append({"controller_id": d.device_id, "owner": who, "level": "warning", "owner_id": d.owner_id,
                              "text": f"Tank runs out in about {_ago_text(h)}"})
        if not online and d.last_seen and (now - as_aware(d.last_seen)) > timedelta(hours=1):
            watch.append({"controller_id": d.device_id, "owner": who, "level": "warning", "owner_id": d.owner_id,
                          "text": f"Offline for {_ago_text(_hours(d.last_seen, now))}"})
    totals = {k: round(v, 1) if isinstance(v, float) else v for k, v in totals.items()}

    # the latest happenings across all sites
    names = {d.device_id: _name(owners.get(d.owner_id)) or d.device_id for d in ctrls}
    feed = []
    for e in db.scalars(select(MotorEvent).where(MotorEvent.ts >= now - timedelta(hours=12)).order_by(MotorEvent.ts.desc()).limit(30)):
        feed.append({"at": e.ts, "kind": "motor_on" if e.motor_on else "motor_off", "controller_id": e.controller_id,
                     "site": names.get(e.controller_id, e.controller_id),
                     "text": ("Motor started" if e.motor_on else "Motor stopped") + (f" · {e.reason}" if e.reason else "")})
    for a in db.scalars(select(Alert).where(Alert.started_at >= now - timedelta(hours=24)).order_by(Alert.started_at.desc()).limit(30)):
        feed.append({"at": a.started_at, "kind": f"alert_{a.level}", "controller_id": a.controller_id,
                     "site": names.get(a.controller_id, a.controller_id), "text": alerts.KINDS.get(a.kind, ("", a.kind, ""))[1]})
    feed.sort(key=lambda x: as_aware(x["at"]), reverse=True)
    order = {"critical": 0, "warning": 1}
    watch.sort(key=lambda w: order.get(w["level"], 2))
    return {"at": now, "totals": totals, "sites": sites, "watch": watch[:12], "feed": feed[:30]}


# ---------- audit log ----------

def _audit_out(e: AuditEvent, by_id: dict) -> dict:
    return {"id": e.id, "at": e.at, "actor_id": e.actor_id, "actor_role": e.actor_role, "actor_name": e.actor_name,
            "impersonator_id": e.impersonator_id, "impersonator": _name(by_id.get(e.impersonator_id)) if e.impersonator_id else "",
            "action": e.action, "target_type": e.target_type, "target_id": e.target_id, "summary": e.summary,
            "method": e.method, "path": e.path, "status": e.status, "ok": e.status < 400, "ip": e.ip}


@router.get("/audit")
def audit_log(response: Response, q: str | None = None, actor_id: int | None = None, role: str | None = None,
              target_type: str | None = None, target_id: str | None = None, result: str | None = None, days: int = 30,
              page: Page = Depends(page_params(default=100, maximum=1000)),
              _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Who changed what, newest first. result = ok / failed."""
    query = select(AuditEvent).where(AuditEvent.at >= utcnow() - timedelta(days=min(max(days, 1), 400)))
    if actor_id:
        query = query.where(AuditEvent.actor_id == actor_id)
    if role:
        query = query.where(AuditEvent.actor_role == role)
    if target_type:
        query = query.where(AuditEvent.target_type == target_type)
    if target_id:
        query = query.where(AuditEvent.target_id == target_id)
    if result == "ok":
        query = query.where(AuditEvent.status < 400)
    elif result == "failed":
        query = query.where(AuditEvent.status >= 400)
    if q and q.strip():
        s = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(AuditEvent.action).like(s), func.lower(AuditEvent.summary).like(s),
                                func.lower(AuditEvent.actor_name).like(s), func.lower(AuditEvent.target_id).like(s)))
    by_id = {u.id: u for u in db.scalars(select(User).where(User.role == "admin"))}
    return [_audit_out(e, by_id) for e in paginate(db, query.order_by(AuditEvent.id.desc()), page, response)]


# ---------- system health and backups ----------

def _sqlite_path() -> Path | None:
    if engine.url.get_backend_name() != "sqlite" or not engine.url.database:
        return None
    return Path(engine.url.database).resolve()


@router.get("/health")
def health(request: Request, _admin: User = AdminUser, db: Session = Depends(get_db)):
    """Is everything working: the server, the database, data coming in from the controllers, MQTT, email / SMS."""
    now = utcnow()
    path = _sqlite_path()
    counts = {}
    for label, model in (("users", User), ("devices", Device), ("readings", Reading), ("motor_events", MotorEvent),
                         ("device_events", DeviceEvent), ("commands", Command), ("alerts", Alert), ("audit_events", AuditEvent)):
        counts[label] = db.scalar(select(func.count()).select_from(model)) or 0
    last_reading = db.scalar(select(func.max(Reading.ts)))
    ctrls = db.scalars(select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))).all()
    disk = shutil.disk_usage(path.parent if path else Path.cwd())
    return {
        "server": {"version": request.app.version, "started_at": STARTED_AT,
                   "uptime_hours": round((now - STARTED_AT).total_seconds() / 3600, 1),
                   "python": sys.version.split()[0], "platform": platform.platform(terse=True)},
        "database": {"kind": engine.url.get_backend_name(), "size_mb": round(path.stat().st_size / 1e6, 2) if path and path.exists() else None,
                     "counts": counts},
        "ingest": {"last_reading": last_reading,
                   "readings_last_hour": db.scalar(select(func.count()).select_from(Reading).where(Reading.ts >= now - timedelta(hours=1))) or 0,
                   "readings_last_day": db.scalar(select(func.count()).select_from(Reading).where(Reading.ts >= now - timedelta(days=1))) or 0,
                   "controllers_installed": len(ctrls),
                   "controllers_reporting": sum(1 for d in ctrls if _online(d, now))},
        "mqtt": mqtt_bridge.info(),
        "alerts": {"channels": alerts.channel_status(), "sms_provider": config.SMS_PROVIDER, "email_ready": alerts.email_ready()},
        "disk": {"free_gb": round(disk.free / 1e9, 1), "total_gb": round(disk.total / 1e9, 1)},
        "backups": _backups_list(),
        "backups_supported": path is not None,
    }


BACKUP_NAME = re.compile(r"^jalota-\d{8}-\d{6}\.db$")
KEEP_BACKUPS = 10


def _backup_dir() -> Path | None:
    path = _sqlite_path()
    return path.parent / "backups" if path else None


def _backups_list() -> list[dict]:
    d = _backup_dir()
    if not d or not d.exists():
        return []
    files = sorted((p for p in d.iterdir() if BACKUP_NAME.match(p.name)), key=lambda p: p.name, reverse=True)
    return [{"name": p.name, "size_mb": round(p.stat().st_size / 1e6, 2), "created_at": p.stat().st_mtime} for p in files]


@router.post("/backups", status_code=201)
def make_backup(request: Request, _admin: User = AdminUser):
    """Copy the database to backups/ next to it (safe while the app runs). The newest 10 copies are kept."""
    path, d = _sqlite_path(), _backup_dir()
    if path is None or d is None:
        raise HTTPException(400, "Backups from the app work with the SQLite database. For PostgreSQL use pg_dump on the server.")
    d.mkdir(parents=True, exist_ok=True)
    name = f"jalota-{utcnow().astimezone(LOCAL_TZ).strftime('%Y%m%d-%H%M%S')}.db"
    src, dst = sqlite3.connect(str(path)), sqlite3.connect(str(d / name))
    try:
        with dst:
            src.backup(dst)
    finally:
        src.close()
        dst.close()
    for old in sorted((p for p in d.iterdir() if BACKUP_NAME.match(p.name)), key=lambda p: p.name, reverse=True)[KEEP_BACKUPS:]:
        old.unlink(missing_ok=True)
    audit.note(request, "Made a database backup", "system", name, name)
    return {"name": name, "backups": _backups_list()}


@router.get("/backups/{name}")
def download_backup(name: str, request: Request, _admin: User = AdminUser):
    d = _backup_dir()
    if d is None or not BACKUP_NAME.match(name) or not (d / name).exists():
        raise HTTPException(404, "Backup not found")
    audit.record(request, "Downloaded a database backup", "system", name, name)
    return FileResponse(d / name, media_type="application/octet-stream", filename=name)


# ---------- settings ----------

class FiguresIn(BaseModel):
    sample: bool = True
    installations_auto: bool = True
    installations: int = Field(default=0, ge=0, le=10_000_000)
    water_million_litres: float = Field(default=0, ge=0, le=1_000_000)
    energy_kwh: int = Field(default=0, ge=0, le=10_000_000_000)


class PumpIn(BaseModel):
    power_kw: float = Field(default=0.75, gt=0, le=100)
    flow_lph: int = Field(default=1500, gt=0, le=1_000_000)


class ContactIn(BaseModel):
    phone: str = Field(default="", max_length=30)
    whatsapp: str = Field(default="", max_length=30)
    email: str = Field(default="", max_length=200)
    address: str = Field(default="", max_length=400)
    hours: str = Field(default="", max_length=120)
    notify_enquiries: bool = True          # email each new enquiry to the address above


class SettingsIn(BaseModel):
    figures: FiguresIn | None = None
    pump: PumpIn | None = None
    contact: ContactIn | None = None


def installed_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Device).where(Device.kind == "motor", Device.owner_id.isnot(None))) or 0


@router.get("/settings")
def read_settings(_admin: User = AdminUser, db: Session = Depends(get_db)):
    s = get_settings(db)
    return {**s, "installed_now": installed_count(db),
            "figures_saved": db.get(AppSetting, "figures") is not None}


@router.put("/settings")
def save_settings(body: SettingsIn, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    changed = []
    for key, value in (("figures", body.figures), ("pump", body.pump), ("contact", body.contact)):
        if value is None:
            continue
        row = db.get(AppSetting, key)
        if row is None:
            row = AppSetting(key=key)
            db.add(row)
        row.value = value.model_dump()
        row.updated_by_id = admin.id
        row.updated_at = utcnow()
        changed.append(key)
    db.commit()
    audit.note(request, "Changed settings", "settings", ",".join(changed), ", ".join(changed))
    return read_settings(admin, db)


# ---------- enquiries (from the footer of the home page) ----------

class EnquiryPatch(BaseModel):
    status: str | None = Field(default=None, pattern=r"^(new|done)$")
    note: str | None = Field(default=None, max_length=300)


def _enquiry_out(q: Enquiry) -> dict:
    return {"id": q.id, "name": q.name, "contact": q.contact, "topic": q.topic, "message": q.message, "status": q.status,
            "note": q.note, "created_at": q.created_at, "handled_at": q.handled_at}


@router.get("/enquiries")
def list_enquiries(response: Response, status: str | None = None, q: str | None = None,
                   page: Page = Depends(page_params(default=50, maximum=500)),
                   _admin: User = AdminUser, db: Session = Depends(get_db)):
    query = select(Enquiry)
    if status in ("new", "done"):
        query = query.where(Enquiry.status == status)
    if q and q.strip():
        s = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(Enquiry.name).like(s), func.lower(Enquiry.contact).like(s), func.lower(Enquiry.message).like(s)))
    rows = paginate(db, query.order_by(Enquiry.id.desc()), page, response)
    return [_enquiry_out(r) for r in rows]


@router.patch("/enquiries/{enquiry_id}")
def update_enquiry(enquiry_id: int, body: EnquiryPatch, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    """Mark an enquiry as answered (or open again) and keep a note of what was done."""
    row = db.get(Enquiry, enquiry_id)
    if row is None:
        raise HTTPException(404, "Enquiry not found")
    if body.status is not None and body.status != row.status:
        row.status = body.status
        row.handled_at, row.handled_by_id = (utcnow(), admin.id) if body.status == "done" else (None, None)
    if body.note is not None:
        row.note = body.note.strip()
    db.commit()
    audit.note(request, "Updated an enquiry", "enquiry", row.id, f"{row.name}: {row.status}")
    return _enquiry_out(row)


# ---------- announcements ----------

class AnnouncementIn(BaseModel):
    text: str = Field(min_length=3, max_length=400)
    level: str = Field(default="info", pattern=r"^(info|warning|critical)$")
    roles: list[str] = []
    ends_at: str | None = None        # ISO date-time, empty = until switched off
    active: bool = True


def _ann_out(a: Announcement) -> dict:
    return {"id": a.id, "text": a.text, "level": a.level, "roles": a.roles or [], "starts_at": a.starts_at,
            "ends_at": a.ends_at, "active": a.active, "created_at": a.created_at}


def _parse_end(value: str | None):
    if not value:
        return None
    from datetime import datetime
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, "Enter a valid end date")
    return dt if dt.tzinfo else dt.replace(tzinfo=LOCAL_TZ)


@router.get("/announcements")
def list_announcements(_admin: User = AdminUser, db: Session = Depends(get_db)):
    return [_ann_out(a) for a in db.scalars(select(Announcement).order_by(Announcement.id.desc()).limit(100))]


@router.post("/announcements", status_code=201)
def create_announcement(body: AnnouncementIn, request: Request, admin: User = AdminUser, db: Session = Depends(get_db)):
    roles = [r for r in body.roles if r in ROLES]
    a = Announcement(text=body.text.strip(), level=body.level, roles=roles, ends_at=_parse_end(body.ends_at),
                     active=body.active, created_by_id=admin.id)
    db.add(a)
    db.commit()
    db.refresh(a)
    audit.note(request, "Posted an announcement", "announcement", a.id,
               f"To {', '.join(roles) or 'everyone'}: {a.text[:120]}")
    return _ann_out(a)


@router.patch("/announcements/{ann_id}")
def update_announcement(ann_id: int, body: AnnouncementIn, request: Request, _admin: User = AdminUser, db: Session = Depends(get_db)):
    a = db.get(Announcement, ann_id)
    if a is None:
        raise HTTPException(404, "Announcement not found")
    a.text, a.level, a.active = body.text.strip(), body.level, body.active
    a.roles = [r for r in body.roles if r in ROLES]
    a.ends_at = _parse_end(body.ends_at)
    db.commit()
    audit.note(request, "Changed an announcement", "announcement", a.id, ("shown" if a.active else "hidden") + f": {a.text[:120]}")
    return _ann_out(a)


@router.delete("/announcements/{ann_id}", status_code=204)
def delete_announcement(ann_id: int, request: Request, _admin: User = AdminUser, db: Session = Depends(get_db)):
    a = db.get(Announcement, ann_id)
    if a is None:
        raise HTTPException(404, "Announcement not found")
    db.delete(a)
    db.commit()
    audit.note(request, "Deleted an announcement", "announcement", ann_id, "")


# ---------- hardware stock ----------

@router.get("/stock")
def stock(_admin: User = AdminUser, db: Session = Depends(get_db)):
    """Boards made (programmed), waiting in stock (no owner yet), installed, and installed ones that have gone quiet."""
    now = utcnow()
    by_id = {u.id: u for u in db.scalars(select(User))}
    devices = db.scalars(select(Device).order_by(Device.device_id)).all()
    week = now - timedelta(days=7)
    summary = {}
    for kind in ("motor", "sensor"):
        ds = [d for d in devices if d.kind == kind]
        summary[kind] = {
            "made": sum(1 for d in ds if d.programmed_at),
            "in_stock": sum(1 for d in ds if not d.owner_id),
            "installed": sum(1 for d in ds if d.owner_id),
            "never_reported": sum(1 for d in ds if d.owner_id and not d.last_seen),
            "quiet_7_days": sum(1 for d in ds if d.owner_id and d.last_seen and as_aware(d.last_seen) < week),
            "total": len(ds),
        }
    in_stock = [{"device_id": d.device_id, "kind": d.kind, "fw_version": d.fw_version, "programmed_at": d.programmed_at,
                 "programmed_by": _name(by_id.get(d.programmed_by_id)), "created_at": d.created_at}
                for d in devices if not d.owner_id]
    quiet = [{"device_id": d.device_id, "kind": d.kind, "owner": _name(by_id.get(d.owner_id)), "last_seen": d.last_seen,
              "technician": _name(by_id.get(d.technician_id))}
             for d in devices if d.owner_id and (not d.last_seen or as_aware(d.last_seen) < week)]
    return {"summary": summary, "in_stock": in_stock, "quiet": quiet}
