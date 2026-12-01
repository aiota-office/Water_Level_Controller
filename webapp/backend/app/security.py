"""Password hashing (PBKDF2, Python standard library) and login tokens (JWT)."""
import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

import jwt

from . import config

_ITERATIONS = 200_000


def hash_secret(plain: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", plain.encode(), salt, _ITERATIONS)
    return "pbkdf2$%d$%s$%s" % (
        _ITERATIONS,
        base64.b64encode(salt).decode(),
        base64.b64encode(digest).decode(),
    )


def verify_secret(plain: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        _, iterations, salt_b64, digest_b64 = stored.split("$")
        digest = hashlib.pbkdf2_hmac("sha256", plain.encode(), base64.b64decode(salt_b64), int(iterations))
        return hmac.compare_digest(digest, base64.b64decode(digest_b64))
    except (ValueError, TypeError):
        return False


def new_device_key() -> str:
    """Key the technician types into the motor controller (SET KEY ...)."""
    return secrets.token_hex(12)


def create_access_token(user_id: int, role: str, session_id: int) -> str:
    """Short-lived login token. `sid` is the login session it belongs to (see LoginSession)."""
    payload = {
        "sub": str(user_id),
        "role": role,
        "sid": session_id,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=config.ACCESS_MINUTES),
    }
    return jwt.encode(payload, config.JWT_SECRET, algorithm="HS256")


VIEW_AS_MINUTES = 30


def create_view_token(target_id: int, target_role: str, admin_id: int, admin_session_id: int) -> str:
    """Admin "view as this user": a short, read-only token for the user's own pages. It rides on the admin's login
    session (`sid`), so ending the admin's login ends the view too; `imp` names the admin. There is no refresh token."""
    payload = {
        "sub": str(target_id),
        "role": target_role,
        "sid": admin_session_id,
        "imp": admin_id,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=VIEW_AS_MINUTES),
    }
    return jwt.encode(payload, config.JWT_SECRET, algorithm="HS256")


def decode_token(token: str, verify_exp: bool = True) -> dict:
    return jwt.decode(token, config.JWT_SECRET, algorithms=["HS256"], options={"verify_exp": verify_exp})


def new_refresh_token() -> tuple[str, str]:
    """(token for the browser, hash for the database). The token is long and random, so a plain SHA-256 is enough."""
    token = secrets.token_urlsafe(32)
    return token, hash_refresh_token(token)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# Commands that carry a secret. Their value is hidden in every list and wiped from the database once the command is over.
SECRET_COMMANDS = ("SET PASS ", "SET PASS2 ", "SET KEY ", "SET MQTTPASS ")


def mask_command(text: str) -> str:
    up = text.upper()
    for prefix in SECRET_COMMANDS:
        if up.startswith(prefix):
            return text[:len(prefix)] + "********"
    return text
