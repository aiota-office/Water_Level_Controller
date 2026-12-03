"""AI helper: ask a question about one site in plain words (see assistant.py). Every login can use it for the
controllers it can see; an owner only for their own."""
import math

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import assistant
from ..db import get_db
from ..deps import current_user, get_visible_controller
from ..models import User

router = APIRouter(prefix="/assistant", tags=["AI helper"])


class AskIn(BaseModel):
    device_id: str = Field(min_length=3, max_length=40)
    question: str = Field(min_length=3, max_length=600)
    lang: str = Field(default="en", pattern=r"^(en|hi|mr|kn)$")


@router.get("/status")
def status(_user: User = Depends(current_user)):
    return {"enabled": assistant.enabled(), "daily_limit": assistant.daily.max_failures}


@router.post("/ask")
def ask(body: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Answer one question about one controller from its own records (status, motor history, event log, alerts,
    usage, forecast, pump health). The answer is written by Claude and can be wrong."""
    if not assistant.enabled():
        raise HTTPException(503, "The AI helper is not switched on. The admin can turn it on with ANTHROPIC_API_KEY in the server's .env.")
    dev = get_visible_controller(db, user, body.device_id.strip().upper())
    wait = assistant.daily.wait_seconds(str(user.id))
    if wait:
        hours = math.ceil(wait / 3600)
        raise HTTPException(429, f"You have asked {assistant.daily.max_failures} questions today. Try again in about {hours} hour{'s' if hours != 1 else ''}.",
                            headers={"Retry-After": str(wait)})
    context = assistant.site_context(db, dev, staff=user.role != "owner")
    try:
        out = assistant.ask(context, body.question, body.lang)
    except assistant.HelperError as e:
        raise HTTPException(e.status, e.message) from None
    assistant.daily.fail(str(user.id))      # counts as one of today's questions
    return {"device_id": dev.device_id, **out}
