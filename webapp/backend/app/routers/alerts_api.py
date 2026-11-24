"""Alerts for the web app: the list (the owner's dashboard banner) and a developer test message.
Owners don't set anything up: alerts go to the email and phone in their account (see alerts.py)."""
from datetime import timedelta

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import alerts, config
from ..db import get_db
from ..deps import Page, current_user, page_params, paginate, require_roles, visible_devices_query
from ..models import Alert, Device, User, utcnow

router = APIRouter(prefix="/alerts", tags=["alerts"])


def _alert_out(a: Alert) -> dict:
    return {"id": a.id, "controller_id": a.controller_id, "kind": a.kind, "subject": a.subject, "level": a.level,
            "title": alerts.KINDS.get(a.kind, ("", a.kind, ""))[1], "text": a.text, "started_at": a.started_at,
            "cleared_at": a.cleared_at, "active": a.cleared_at is None, "sent": a.sent or {}}


@router.get("")
def list_alerts(response: Response, active: bool = False, controller: str | None = None, days: int = 30,
                page: Page = Depends(page_params(default=200, maximum=500)),
                user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Alerts of the controllers this user can see, newest first (active only with active=true)."""
    ids = select(visible_devices_query(user).where(Device.kind == "motor").subquery().c.device_id)
    q = select(Alert).where(Alert.controller_id.in_(ids))
    if controller:
        q = q.where(Alert.controller_id == controller.upper())
    if active:
        q = q.where(Alert.cleared_at.is_(None))
    else:
        q = q.where(Alert.started_at >= utcnow() - timedelta(days=min(max(days, 1), 365)))
    return [_alert_out(a) for a in paginate(db, q.order_by(Alert.started_at.desc()), page, response)]


class TestIn(BaseModel):
    email: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=30)


@router.get("/status")
def status(_user: User = Depends(require_roles("developer"))):
    """Which alert channels are on (ALERT_CHANNELS) and whether each one is set up."""
    return {"channels": alerts.channel_status(), "sms_provider": config.SMS_PROVIDER}


@router.post("/test")
def send_test(body: TestIn, _user: User = Depends(require_roles("developer"))):
    """Developer: check the email / SMS setup by sending a test alert to this email and phone."""
    return {"results": alerts.deliver(body.email.strip(), body.phone.strip(), "Test alert",
                                      "Alerts reach you here. This is only a test.")}
