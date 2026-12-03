"""Two-step login: the 6-digit codes of an authenticator app (Google Authenticator, Microsoft Authenticator, Authy ...).
Standard TOTP (RFC 6238): HMAC-SHA1 of the 30-second time step, with the shared secret the app got from the QR code.
Standard library only. Also the one-time recovery codes for when the phone is lost."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from .security import hash_secret, verify_secret

STEP_S = 30
DIGITS = 6
WINDOW = 1            # also accept the code just before / after (a phone clock a little off)
ISSUER = "JALOTA"
RECOVERY_CODES = 8


def new_secret() -> str:
    """A random 160-bit secret in base32 (what authenticator apps expect)."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def otpauth_uri(secret: str, account: str) -> str:
    """What the QR code holds: the app adds an entry "JALOTA (account)" from it."""
    label = quote(f"{ISSUER}:{account}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(ISSUER)}&algorithm=SHA1&digits={DIGITS}&period={STEP_S}"


def code_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    number = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(number % 10 ** DIGITS).zfill(DIGITS)


def verify(secret: str | None, code: str, last_step: int | None = None, now: float | None = None) -> int | None:
    """The time step the code belongs to, or None. A step at or before `last_step` was used already (a code works
    once), so a code someone saw over a shoulder can't be used again."""
    if not secret:
        return None
    code = "".join(ch for ch in str(code) if ch.isdigit())
    if len(code) != DIGITS:
        return None
    now_step = int((now if now is not None else time.time()) // STEP_S)
    for step in range(now_step - WINDOW, now_step + WINDOW + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(code_at(secret, step), code):
            return step
    return None


def new_recovery_codes() -> tuple[list[str], list[str]]:
    """(codes to show once, their hashes to keep). Each code is like "k7m2-9qxd" and works once."""
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    codes = ["".join(secrets.choice(alphabet) for _ in range(4)) + "-" + "".join(secrets.choice(alphabet) for _ in range(4))
             for _ in range(RECOVERY_CODES)]
    return codes, [hash_secret(c) for c in codes]


def use_recovery_code(hashes: list[str] | None, code: str) -> list[str] | None:
    """The hashes left after using `code`, or None when it isn't one of them."""
    code = code.strip().lower().replace(" ", "")
    if len(code) == 8 and "-" not in code:
        code = code[:4] + "-" + code[4:]
    for h in hashes or []:
        if verify_secret(code, h):
            return [x for x in hashes if x != h]
    return None
