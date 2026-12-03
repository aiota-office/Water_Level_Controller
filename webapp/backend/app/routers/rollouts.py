"""Step-by-step firmware updates over Wi-Fi (the Developer and Admin logins). See rollout.py for how they work."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, rollout
from ..db import get_db
from ..deps import require_roles
from ..models import Rollout, User
from .firmware import get_template, ota_base_url

router = APIRouter(prefix="/firmware/rollouts", tags=["developer firmware"])
staff = require_roles("developer")          # the Admin login passes too


class RolloutIn(BaseModel):
    template_id: int | None = None           # firmware library version; default = the current one
    first_pct: int = Field(default=10, ge=1, le=100)
    soak_min: int = Field(default=30, ge=5, le=24 * 60)
    device_ids: list[str] | None = None      # only these controllers (default: every installed one that needs it)
    dry_run: bool = False                    # just say who would get it


@router.get("")
def list_rollouts(_user: User = Depends(staff), db: Session = Depends(get_db)):
    return [rollout.view(r) for r in db.scalars(select(Rollout).order_by(Rollout.id.desc()).limit(20))]


@router.post("", status_code=201)
def start_rollout(body: RolloutIn, request: Request, user: User = Depends(staff), db: Session = Depends(get_db)):
    """Start a step-by-step update (or, with dry_run, show who would get it and who is left out)."""
    t = get_template(db, "motor", body.template_id)
    if body.dry_run:
        ok, left = rollout.eligible(db, t.version, body.device_ids)
        first = max(1, -(-len(ok) * body.first_pct // 100)) if ok else 0
        return {"version": t.version, "template_id": t.id, "targets": [d.device_id for d in ok], "first_group": first, "left_out": left}
    r = rollout.create(db, user, ota_base_url(request), t.id, body.first_pct, body.soak_min, body.device_ids)
    audit.note(request, "Started a step-by-step update", "firmware", r.id,
               f"{r.version} to {len(r.devices)} controllers, first {r.first_pct}% then wait {r.soak_min} min")
    return rollout.view(r)


def _get(db: Session, rollout_id: int) -> Rollout:
    r = db.get(Rollout, rollout_id)
    if r is None:
        raise HTTPException(404, "Update not found")
    return r


@router.post("/{rollout_id}/stop")
def stop_rollout(rollout_id: int, request: Request, put_back: bool = False, user: User = Depends(staff), db: Session = Depends(get_db)):
    """Stop: controllers still waiting are not updated. `put_back` also sends the old version back to the first group."""
    r = _get(db, rollout_id)
    if r.state not in rollout.ACTIVE:
        raise HTTPException(409, "This update has already finished.")
    rollout.stop(db, r, f"Stopped by {user.name or user.email}", put_back=put_back)
    audit.note(request, "Stopped a step-by-step update", "firmware", r.id, f"{r.version}{' and put the old version back' if put_back else ''}")
    return rollout.view(r)


@router.post("/{rollout_id}/continue")
def continue_rollout(rollout_id: int, request: Request, _user: User = Depends(staff), db: Session = Depends(get_db)):
    """End the watch period now and update everyone else."""
    r = _get(db, rollout_id)
    if r.state != "watching":
        raise HTTPException(409, "Only an update that is watching its first group can go on early.")
    from ..models import utcnow
    r.watch_until = utcnow()
    db.commit()
    rollout.tick(db)
    audit.note(request, "Sent a step-by-step update to everyone", "firmware", r.id, r.version)
    return rollout.view(r)
