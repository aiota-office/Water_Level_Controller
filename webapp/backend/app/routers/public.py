"""Things every page may read: the home page figures and contact details (no login needed), the enquiry form of the
home page footer, and the admin's announcements for this login."""
import re

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import alerts, config, ratelimit
from ..db import get_db
from ..deps import current_user
from ..models import Announcement, AppSetting, Enquiry, User, utcnow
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


@router.get("/public/contact")
def contact(db: Session = Depends(get_db)):
    """The company's contact details for the footer, as the admin typed them in Settings. Empty fields stay empty."""
    c = get_settings(db)["contact"]
    return {k: c.get(k, "") for k in ("phone", "whatsapp", "email", "address", "hours")}


TOPICS = {"general": "General question", "buy": "I want to buy JALOTA", "install": "Installation or visit",
          "support": "Help with my system", "partner": "Partnership or dealer"}
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class EnquiryIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    contact: str = Field(min_length=5, max_length=200)             # a phone number or an email
    topic: str = Field(default="general", pattern=r"^(general|buy|install|support|partner)$")
    message: str = Field(min_length=10, max_length=2000)
    website: str = Field(default="", max_length=200)               # a trap for bots: people leave it empty


def _tell_the_team(to: str, e_name: str, e_contact: str, topic: str, message: str) -> None:
    alerts._send_email(to, f"JALOTA enquiry: {TOPICS.get(topic, topic)}",
                       f"Name: {e_name}\nReach them on: {e_contact}\nAbout: {TOPICS.get(topic, topic)}\n\n{message}\n\n"
                       "Reply to them directly. It is also in Admin > Enquiries.")


@router.post("/public/enquiries", status_code=201)
def send_enquiry(body: EnquiryIn, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """A question from the footer of the home page. No login. A few per address per hour; the admin reads them under
    Enquiries (and gets an email when an email address is set in Settings)."""
    contact_text = body.contact.strip()
    digits = re.sub(r"\D", "", contact_text)
    if not EMAIL.match(contact_text) and not 8 <= len(digits) <= 15:
        raise HTTPException(422, "contact: enter a phone number or an email address we can reply to")
    ip = ratelimit.client_ip(request)
    if body.website.strip():                       # a bot filled the hidden field: say thanks, keep nothing
        return {"ok": True}
    ratelimit.check_enquiry(ip)
    row = Enquiry(name=body.name.strip(), contact=contact_text, topic=body.topic, message=body.message.strip(), ip=ip)
    db.add(row)
    db.commit()
    c = get_settings(db)["contact"]
    if c.get("notify_enquiries") and EMAIL.match(c.get("email", "")) and alerts.email_ready():
        tasks.add_task(_tell_the_team, c["email"], row.name, row.contact, row.topic, row.message)
    return {"ok": True}


@router.get("/public/info")
def info():
    """The web app's public address (PUBLIC_URL), for the QR stickers on the devices. "" when it isn't set."""
    from .. import config
    return {"public_url": config.PUBLIC_URL}


@router.get("/announcements")
def my_announcements(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Announcements for this login that are switched on and not over yet."""
    now = utcnow()
    rows = db.scalars(select(Announcement).where(
        Announcement.active.is_(True), Announcement.starts_at <= now,
        or_(Announcement.ends_at.is_(None), Announcement.ends_at > now)).order_by(Announcement.id.desc())).all()
    return [{"id": a.id, "text": a.text, "level": a.level, "ends_at": a.ends_at}
            for a in rows if not a.roles or user.role in a.roles]
