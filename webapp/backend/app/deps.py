"""Shared request helpers: current user, role checks, and 'can this user see this device'."""
from fastapi import Depends, HTTPException, Query, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .db import get_db
from .models import Device, LoginSession, User
from .security import decode_token

_bearer = HTTPBearer(auto_error=False)


def current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    expired = HTTPException(status.HTTP_401_UNAUTHORIZED, "Login expired, please log in again")
    try:
        payload = decode_token(creds.credentials)
        user_id, session_id = int(payload["sub"]), int(payload["sid"])
    except Exception:
        raise expired
    session = db.get(LoginSession, session_id)
    if session is None or session.revoked or session.user_id != user_id:
        raise expired                       # logged out, or the password was changed: the token no longer works
    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not found or disabled")
    request.state.session_id = session_id
    return user


def revoke_sessions(db: Session, user_id: int, keep: int | None = None) -> None:
    """End every login of this user (except session `keep`). The caller commits."""
    for s in db.scalars(select(LoginSession).where(LoginSession.user_id == user_id, LoginSession.revoked.is_(False))):
        if s.id != keep:
            s.revoked = True


class Page:
    """?limit= and ?offset= of a list. The list itself stays a plain array; the total comes in X-Total-Count."""
    def __init__(self, limit: int, offset: int):
        self.limit, self.offset = limit, offset


def page_params(default: int = 1000, maximum: int = 1000):
    """Dependency for a list endpoint. `default` is how many come back when ?limit is not given."""
    def dep(
        limit: int | None = Query(None, ge=1, le=maximum, description=f"How many to return (default {default}, at most {maximum})"),
        offset: int = Query(0, ge=0, description="How many to skip, for the next page"),
    ) -> Page:
        return Page(default if limit is None else limit, offset)
    return dep


def paginate(db: Session, q, page: Page, response: Response):
    """Run a select() one page at a time; the total number of matches goes into the X-Total-Count header."""
    total = db.scalar(select(func.count()).select_from(q.order_by(None).subquery()))
    response.headers["X-Total-Count"] = str(total or 0)
    return db.scalars(q.limit(page.limit).offset(page.offset)).all()


def require_roles(*roles: str):
    def checker(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Your role cannot do this")
        return user

    return checker


def visible_devices_query(user: User):
    """Devices a user may see.
    developer / supporter: all. technician: devices they installed or of owners they created.
    owner: their own devices."""
    q = select(Device)
    if user.role == "owner":
        q = q.where(Device.owner_id == (user.parent_id or user.id))   # a family member sees the owner's devices
    elif user.role == "technician":
        my_owner_ids = select(User.id).where(User.created_by_id == user.id)
        q = q.where((Device.technician_id == user.id) | (Device.owner_id.in_(my_owner_ids)))
    return q


def require_control(user: User) -> None:
    """Family members added as "view only" can look but not change anything."""
    if user.role == "owner" and user.parent_id and user.can_control is False:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Your account can only view. Ask the owner to let you control the motor.")


def get_visible_controller(db: Session, user: User, controller_id: str) -> Device:
    dev = db.scalars(
        visible_devices_query(user).where(Device.device_id == controller_id, Device.kind == "motor")
    ).first()
    if dev is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Motor controller not found")
    return dev
