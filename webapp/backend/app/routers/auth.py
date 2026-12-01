import re
import secrets
import smtplib
from datetime import timedelta
from email.message import EmailMessage

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import audit, config, ratelimit
from ..db import get_db
from ..deps import current_user, revoke_sessions
from ..models import Issue, LoginSession, PasswordReset, User, utcnow
from ..schemas import (ChangePasswordIn, ForgotIn, LoginIn, LoginOut, LogoutIn, ProfileIn, RefreshIn, ResetIn, TokenOut,
                       UserOut)
from ..security import (create_access_token, decode_token, hash_refresh_token, hash_secret, new_refresh_token,
                        verify_secret)

router = APIRouter(prefix="/auth", tags=["login"])

_BAD_LOGIN = "Login expired, please log in again"


@router.post("/login", response_model=LoginOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    """Log in. Returns a short-lived access token (`token`) and a `refresh_token` that renews it (POST /auth/refresh).
    After a few wrong passwords for the same email from the same address the answer is 429 for a while."""
    email = body.email.strip().lower()
    ip = ratelimit.client_ip(request)
    user = db.scalars(select(User).where(User.email == email)).first()
    who = (user.id, user.role, email) if user else (None, "", email)

    def refuse(action: str, code: int, detail: str):
        audit.note(request, action, "user", user.id if user else "", f"{email} on the {body.role or 'any'} login", actor=who)
        return HTTPException(code, detail)

    try:
        ratelimit.check_login(email, ip)
    except HTTPException as e:
        audit.note(request, "Login blocked: too many tries", "user", user.id if user else "", email, actor=who)
        raise e
    if user is None or not verify_secret(body.password, user.password_hash):
        ratelimit.login_failed(email, ip)
        raise refuse("Failed login", status.HTTP_401_UNAUTHORIZED, "Wrong email or password")
    if not user.is_active:
        raise refuse("Login refused: account disabled", status.HTTP_403_FORBIDDEN, "Account disabled")
    if body.role and body.role != user.role:
        raise refuse("Login refused: wrong login page", status.HTTP_403_FORBIDDEN,
                     f"This is a {user.role} account. Use the {user.role.capitalize()} login.")
    ratelimit.login_ok(email, ip)
    audit.note(request, "Logged in", "user", user.id, f"{email} on the {user.role} login", actor=who)
    refresh, refresh_hash = new_refresh_token()
    session = LoginSession(user_id=user.id, refresh_hash=refresh_hash, last_used_at=utcnow(),
                           expires_at=utcnow() + timedelta(days=config.REFRESH_DAYS))
    db.add(session)
    db.commit()
    return LoginOut(token=create_access_token(user.id, user.role, session.id), refresh_token=refresh,
                    expires_in=config.ACCESS_MINUTES * 60, user=UserOut.model_validate(user))


@router.post("/refresh", response_model=TokenOut)
def refresh(body: RefreshIn, db: Session = Depends(get_db)):
    """A new access token for a refresh token that is still good. Each use also keeps the session alive for another
    REFRESH_DAYS, so someone who uses the app now and then stays logged in."""
    session = db.scalars(select(LoginSession).where(LoginSession.refresh_hash == hash_refresh_token(body.refresh_token))).first()
    now = utcnow()
    if session is None or session.revoked or session.expires_at < now:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, _BAD_LOGIN)
    user = db.get(User, session.user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not found or disabled")
    session.last_used_at = now
    session.expires_at = now + timedelta(days=config.REFRESH_DAYS)
    db.commit()
    return TokenOut(token=create_access_token(user.id, user.role, session.id), expires_in=config.ACCESS_MINUTES * 60)


@router.post("/logout", status_code=204)
def logout(body: LogoutIn, request: Request, db: Session = Depends(get_db)):
    """End this login now: its access token and refresh token stop working. Always answers 204 (even when the
    tokens are already dead), so the app can call it without checking anything first."""
    ids = []
    if body.refresh_token:
        s = db.scalars(select(LoginSession).where(LoginSession.refresh_hash == hash_refresh_token(body.refresh_token))).first()
        if s is not None:
            ids.append(s.id)
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        try:   # an access token that has just run out still names its session
            payload = decode_token(header[7:], verify_exp=False)
            if payload.get("imp") is None:      # an admin's "view as" tab ends only the view, never the admin's login
                ids.append(int(payload["sid"]))
        except Exception:
            pass
    for sid in ids:
        s = db.get(LoginSession, sid)
        if s is not None:
            s.revoked = True
    db.commit()


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@router.patch("/me", response_model=UserOut)
def update_me(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Your own profile: name, email, phone, photo."""
    if body.email is not None and body.email.strip().lower() != user.email:
        email = body.email.strip().lower()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            raise HTTPException(400, "Enter a valid email address")
        if db.scalars(select(User).where(User.email == email, User.id != user.id)).first():
            raise HTTPException(409, "That email is already used by another account")
        user.email = email
    if body.name is not None:
        user.name = body.name.strip()
    if body.phone is not None:
        user.phone = body.phone.strip()
    if body.photo is not None:
        user.photo = body.photo or None
    db.commit()
    db.refresh(user)
    return user


# ---------- passwords ----------

@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Change your own password (you must know the current one). Your other logins (other phones and computers)
    are ended; this one stays."""
    ratelimit.check_password_try(user.id)
    if not verify_secret(body.current_password, user.password_hash):
        ratelimit.password_check.fail(str(user.id))
        raise HTTPException(400, "Your current password is not right")
    if body.new_password == body.current_password:
        raise HTTPException(400, "Choose a password different from the current one")
    user.password_hash = hash_secret(body.new_password)
    revoke_sessions(db, user.id, keep=getattr(request.state, "session_id", None))
    db.commit()


def email_enabled() -> bool:
    return bool(config.SMTP_HOST and config.SMTP_FROM)


def _send_code(to: str, name: str, code: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = f"Your password reset code: {code}"
    msg["From"] = config.SMTP_FROM
    msg["To"] = to
    msg.set_content(
        f"Hello {name or ''},\n\nYour JALOTA password reset code is {code}.\n"
        f"It works for {config.RESET_CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.\n"
    )
    with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=20) as smtp:
        smtp.starttls()
        if config.SMTP_USER:
            smtp.login(config.SMTP_USER, config.SMTP_PASSWORD)
        smtp.send_message(msg)


@router.post("/forgot")
def forgot_password(body: ForgotIn, tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """Forgot password. With email set up: a 6-digit code is emailed. Without it (owners): their technician
    gets a request to set a new password. The reply is the same whether the email is registered or not."""
    method = "email" if email_enabled() else "technician"
    user = db.scalars(select(User).where(User.email == body.email.strip().lower(), User.is_active.is_(True))).first()
    if user is None:
        return {"method": method}
    now = utcnow()
    if method == "email":
        recent = db.scalars(select(PasswordReset).where(
            PasswordReset.user_id == user.id, PasswordReset.created_at >= now - timedelta(minutes=30))).all()
        if len(recent) < 3:  # at most 3 codes per half hour
            for old in db.scalars(select(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used.is_(False))):
                old.used = True  # only the newest code works
            code = f"{secrets.randbelow(1_000_000):06d}"
            db.add(PasswordReset(user_id=user.id, code_hash=hash_secret(code),
                                 expires_at=now + timedelta(minutes=config.RESET_CODE_MINUTES)))
            db.commit()
            tasks.add_task(_send_code, user.email, user.name, code)
        return {"method": method}
    if user.role == "owner":
        title = "Password reset requested"
        already = db.scalars(select(Issue).where(
            Issue.owner_id == user.id, Issue.title == title, Issue.status != "resolved",
            Issue.created_at >= now - timedelta(days=1))).first()
        if already is None:
            db.add(Issue(
                owner_id=user.id, title=title, technician_id=user.created_by_id, raised_by_role="owner",
                description="Asked from the login page (Forgot password). Set a new password for this user in "
                            "My users -> the user -> Reset password, then give it to them by phone or in person.",
            ))
            db.commit()
    return {"method": method}


@router.post("/reset", status_code=204)
def reset_password(body: ResetIn, db: Session = Depends(get_db)):
    """Set a new password with the emailed code."""
    wrong = HTTPException(400, "That code is wrong or has expired. Ask for a new one.")
    user = db.scalars(select(User).where(User.email == body.email.strip().lower(), User.is_active.is_(True))).first()
    if user is None:
        raise wrong
    r = db.scalars(select(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used.is_(False))
                   .order_by(PasswordReset.id.desc())).first()
    if r is None or r.expires_at < utcnow() or r.attempts >= 5:
        raise wrong
    if not verify_secret(body.code, r.code_hash):
        r.attempts += 1
        db.commit()
        raise wrong
    r.used = True
    user.password_hash = hash_secret(body.new_password)
    revoke_sessions(db, user.id)    # whoever had the old password is logged out everywhere
    db.commit()


@router.get("/reset-options")
def reset_options():
    """How 'Forgot password' works on this server: emailed code, or a request to the technician."""
    return {"method": "email" if email_enabled() else "technician"}
