"""Accounts.
- Admin creates any account (the admin pages use /admin/users, which also picks an owner's technician).
- Developer creates technician / supporter / developer accounts.
- Technician (and supporter) creates owner accounts: "Create and register user".
"""
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import alerts, config
from ..db import get_db
from ..deps import Page, current_user, page_params, paginate, require_roles, revoke_sessions
from ..models import ROLES, Command, Device, EmailVerification, Issue, LoginSession, Schedule, User, utcnow
from ..schemas import EmailCodeIn, EmailVerifyIn, UserCreate, UserOut, UserUpdate
from ..security import hash_secret, verify_secret

router = APIRouter(prefix="/users", tags=["users"])

# Which roles each role may create
CAN_CREATE = {
    "admin": set(ROLES),
    "developer": {"developer", "technician", "supporter"},
    "technician": {"owner"},
    "supporter": {"owner"},
    "owner": set(),
}


def _visible_users_query(user: User):
    q = select(User)
    if user.role != "admin":
        # Admin accounts are only seen (and so only changed) by admins: otherwise a developer could reset an admin's
        # password and take over the admin login.
        q = q.where(User.role != "admin")
    if user.role == "technician":
        q = q.where(User.created_by_id == user.id)
    elif user.role == "supporter":
        q = q.where(User.role.in_(("owner", "technician")))
    elif user.role == "owner":
        q = q.where(User.id == user.id)
    return q


@router.get("", response_model=list[UserOut])
def list_users(response: Response, role: str | None = None, page: Page = Depends(page_params()),
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = _visible_users_query(user)
    if role:
        q = q.where(User.role == role)
    return paginate(db, q.order_by(User.id), page, response)


# ---------- email check before an account is created ----------

def verification_required() -> bool:
    return bool(config.EMAIL_VERIFY and alerts.email_ready())


@router.get("/email-verification")
def email_verification(_user: User = Depends(require_roles("developer", "technician", "supporter"))):
    """Does this server check an email with a 6-digit code before creating the account?"""
    return {"required": verification_required(), "sender": config.SMTP_FROM if verification_required() else ""}


@router.post("/email-code")
def send_email_code(body: EmailCodeIn, _user: User = Depends(require_roles("technician", "supporter")), db: Session = Depends(get_db)):
    """Email a 6-digit code to the address the account will use (from the address in SMTP_FROM)."""
    if not verification_required():
        raise HTTPException(400, "Email checking is not set up on this server")
    if db.scalars(select(User).where(User.email == body.email)).first():
        raise HTTPException(409, "This email already has an account")
    now = utcnow()
    recent = db.scalars(select(EmailVerification).where(EmailVerification.email == body.email,
                                                        EmailVerification.created_at >= now - timedelta(minutes=30))
                        .order_by(EmailVerification.id.desc())).all()
    if recent and (now - recent[0].created_at).total_seconds() < 30:
        raise HTTPException(429, "A code was just sent. Wait 30 seconds before asking for another.",
                            headers={"Retry-After": "30"})
    if len(recent) >= 5:
        raise HTTPException(429, "Too many codes for this email. Try again in half an hour.",
                            headers={"Retry-After": "1800"})
    code = f"{secrets.randbelow(1_000_000):06d}"
    sent = alerts._send_email(
        body.email, f"Your verification code: {code}",
        f"Hello,\n\nYour JALOTA verification code is {code}.\n"
        f"It works for {config.EMAIL_CODE_MINUTES} minutes. Give it to your technician to finish creating your account.\n"
        "If nobody asked you for it, ignore this email.\n")
    if sent != "sent":
        raise HTTPException(502, f"The email could not be sent ({sent}). Check the SMTP settings in .env.")
    db.add(EmailVerification(email=body.email, code_hash=hash_secret(code), expires_at=now + timedelta(minutes=config.EMAIL_CODE_MINUTES)))
    db.commit()
    return {"sent": True, "minutes": config.EMAIL_CODE_MINUTES}


@router.post("/verify-email")
def verify_email(body: EmailVerifyIn, _user: User = Depends(require_roles("technician", "supporter")), db: Session = Depends(get_db)):
    """Check the 6-digit code that was emailed. The address can then be used to create the account."""
    wrong = HTTPException(400, "That code is wrong or has expired. Ask for a new one.")
    r = db.scalars(select(EmailVerification).where(EmailVerification.email == body.email, EmailVerification.verified_at.is_(None))
                   .order_by(EmailVerification.id.desc())).first()
    if r is None or r.expires_at < utcnow() or r.attempts >= 5:
        raise wrong
    if not verify_secret(body.code, r.code_hash):
        r.attempts += 1
        db.commit()
        raise wrong
    r.verified_at = utcnow()
    db.commit()
    return {"verified": True}


def _email_is_verified(db: Session, email: str) -> bool:
    r = db.scalars(select(EmailVerification).where(EmailVerification.email == email, EmailVerification.verified_at.is_not(None))
                   .order_by(EmailVerification.id.desc())).first()
    return bool(r and utcnow() - r.verified_at < timedelta(minutes=config.EMAIL_VERIFIED_MINUTES))


@router.post("", response_model=UserOut, status_code=201)
def create_user(
    body: UserCreate,
    user: User = Depends(require_roles("developer", "technician", "supporter")),
    db: Session = Depends(get_db),
):
    if body.role not in ROLES:
        raise HTTPException(400, "Unknown role")
    if body.role not in CAN_CREATE[user.role]:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"A {user.role} cannot create a {body.role} account")
    if db.scalars(select(User).where(User.email == body.email)).first():
        raise HTTPException(409, "This email already has an account")
    if body.role == "owner" and verification_required() and not _email_is_verified(db, body.email):
        raise HTTPException(400, "Verify this email first: send the 6-digit code and type it in.")
    new = User(
        email=body.email,
        password_hash=hash_secret(body.password),
        name=body.name,
        phone=body.phone,
        address=body.address,
        role=body.role,
        created_by_id=user.id,
    )
    db.add(new)
    for v in db.scalars(select(EmailVerification).where(EmailVerification.email == body.email)):
        db.delete(v)                                    # the codes have done their job
    db.commit()
    db.refresh(new)
    return new


@router.patch("/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserUpdate, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    target = db.scalars(_visible_users_query(user).where(User.id == user_id)).first()
    if target is None:
        raise HTTPException(404, "User not found")
    if user.role == "owner" and body.is_active is not None:
        raise HTTPException(403, "Owners cannot change account status")
    if user.role == "supporter" and target.role == "technician" and body.password is not None:
        raise HTTPException(403, "Supporters cannot reset technician passwords")
    for field in ("name", "phone", "address", "is_active"):
        value = getattr(body, field)
        if value is not None:
            setattr(target, field, value)
    if body.password:
        target.password_hash = hash_secret(body.password)
    if body.password or body.is_active is False:
        # a new password, or a disabled account, ends their logins (not the one you are using, if it is your own)
        revoke_sessions(db, target.id, keep=getattr(request.state, "session_id", None) if target.id == user.id else None)
    db.commit()
    db.refresh(target)
    return target


@router.delete("/{user_id}", status_code=204)
def delete_user(
    user_id: int,
    user: User = Depends(require_roles("technician", "supporter")),
    db: Session = Depends(get_db),
):
    """Delete a user (owner) account. Their devices go back to the unassigned pool with their history wiped,
    so they can be installed for someone else; their requests and schedules are removed."""
    from .devices import release_device
    target = db.scalars(_visible_users_query(user).where(User.id == user_id)).first()
    if target is None or target.role != "owner":
        raise HTTPException(404, "User not found")
    for dev in db.scalars(select(Device).where(Device.owner_id == target.id)):
        release_device(db, dev)
    for issue in db.scalars(select(Issue).where(Issue.owner_id == target.id)):
        db.delete(issue)
    for sched in db.scalars(select(Schedule).where(Schedule.created_by_id == target.id)):
        db.delete(sched)
    for cmd in db.scalars(select(Command).where(Command.created_by_id == target.id)):
        cmd.created_by_id = user.id  # keep the command history readable without the deleted account
    for sess in db.scalars(select(LoginSession).where(LoginSession.user_id == target.id)):
        db.delete(sess)
    db.flush()
    db.delete(target)
    db.commit()
