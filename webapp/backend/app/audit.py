"""Audit log: who changed what, and when.

Every request that changes something (POST / PUT / PATCH / DELETE) made by a logged-in user is written to the
audit_events table after it has been answered, together with whether it worked. Endpoints can describe the change
better with note(); otherwise the action name comes from the table below. Login attempts are written too (auth.py
notes them). Requests from the controllers themselves (no user) and a few noisy ones are left out.
Nothing secret is ever written: no request bodies, only names, IDs and the descriptions given here.
"""
import logging
import re
from datetime import timedelta

from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request

from . import ratelimit
from .db import SessionLocal
from .models import AuditEvent, utcnow

log = logging.getLogger("uvicorn.error")

KEEP_DAYS = 400            # older rows are removed at start-up
MUTATING = {"POST", "PUT", "PATCH", "DELETE"}

# Requests that change nothing worth recording (or happen many times a minute)
SKIP = (
    re.compile(r"^/auth/refresh$"),
    re.compile(r"^/usb/(serial|read-id|wifi-scan|ports|progress)"),
    re.compile(r"^/devices/[^/]+/usb-status$"),
    re.compile(r"^/users/(email-code|verify-email)$"),
    re.compile(r"^/device/"),                    # the controllers' own reports
)

_ID = r"([^/]+)"
# (method, path pattern, action, what kind of thing it changed, which group holds its id)
ACTIONS = [
    ("POST", rf"^/users$", "Created an account", "user", None),
    ("PATCH", rf"^/users/{_ID}$", "Changed an account", "user", 1),
    ("DELETE", rf"^/users/{_ID}$", "Deleted an account", "user", 1),
    ("PATCH", rf"^/auth/me$", "Changed own profile", "user", "self"),
    ("POST", rf"^/auth/change-password$", "Changed own password", "user", "self"),
    ("POST", rf"^/auth/forgot$", "Asked for a password reset", "user", None),
    ("POST", rf"^/auth/reset$", "Reset a password with a code", "user", None),
    ("POST", rf"^/devices$", "Registered a device", "device", None),
    ("PATCH", rf"^/devices/{_ID}$", "Changed device settings", "device", 1),
    ("DELETE", rf"^/devices/{_ID}$", "Removed a device", "device", 1),
    ("POST", rf"^/devices/{_ID}/commands$", "Sent a command", "device", 1),
    ("POST", rf"^/devices/{_ID}/schedules$", "Added a schedule", "device", 1),
    ("DELETE", rf"^/devices/{_ID}/schedules/{_ID}$", "Removed a schedule", "device", 1),
    ("POST", rf"^/devices/{_ID}/wifi$", "Changed Wi-Fi settings", "device", 1),
    ("DELETE", rf"^/devices/{_ID}/wifi$", "Removed Wi-Fi settings", "device", 1),
    ("POST", rf"^/devices/{_ID}/key$", "Made a new server key", "device", 1),
    ("PATCH", rf"^/devices/{_ID}/site$", "Changed site details", "device", 1),
    ("POST", rf"^/devices/{_ID}/serviced$", "Marked as serviced", "device", 1),
    ("POST", rf"^/devices/{_ID}/away$", "Turned on away mode", "device", 1),
    ("DELETE", rf"^/devices/{_ID}/away$", "Turned off away mode", "device", 1),
    ("POST", rf"^/issues$", "Raised a request", "request", None),
    ("PATCH", rf"^/issues/{_ID}$", "Changed a request's status", "request", 1),
    ("POST", rf"^/issues/{_ID}/notes$", "Replied to a request", "request", 1),
    ("DELETE", rf"^/issues/{_ID}$", "Deleted a request", "request", 1),
    ("POST", rf"^/family$", "Added a family login", "user", None),
    ("PATCH", rf"^/family/{_ID}$", "Changed a family login", "user", 1),
    ("DELETE", rf"^/family/{_ID}$", "Removed a family login", "user", 1),
    ("PUT", rf"^/me/summary$", "Changed the summary email", "user", "self"),
    ("POST", rf"^/firmware/generate$", "Generated firmware", "firmware", None),
    ("PUT", rf"^/firmware/builds/{_ID}/code$", "Edited firmware code", "build", 1),
    ("POST", rf"^/firmware/builds/{_ID}/compile$", "Compiled firmware", "build", 1),
    ("POST", rf"^/firmware/builds/{_ID}/flash$", "Flashed a board", "build", 1),
    ("POST", rf"^/firmware/builds/{_ID}/(verify|result)$", "Checked a flashed board", "build", 1),
    ("POST", rf"^/firmware/ota/{_ID}$", "Started an update over Wi-Fi", "device", 1),
    ("POST", rf"^/firmware/ota-bulk$", "Started updates over Wi-Fi", "device", None),
    ("POST", rf"^/firmware/reflash/{_ID}$", "Re-flashed a board", "device", 1),
    ("POST", rf"^/firmware/templates$", "Added a firmware version", "firmware", None),
    ("POST", rf"^/firmware/templates/{_ID}/activate$", "Made a firmware version current", "firmware", 1),
    ("POST", rf"^/firmware/templates/{_ID}/check$", "Test-built a firmware version", "firmware", 1),
    ("DELETE", rf"^/firmware/templates/{_ID}$", "Deleted a firmware version", "firmware", 1),
    ("POST", rf"^/alerts/test$", "Sent a test alert", "alert", None),
    ("PUT", rf"^/devices/{_ID}/smart-fill$", "Changed smart fill", "device", 1),
    ("POST", rf"^/assistant/ask$", "Asked the AI helper", "assistant", None),
    ("POST", rf"^/auth/two-step/setup$", "Started turning on two-step login", "user", "self"),
]
_COMPILED = [(m, re.compile(p), a, t, g) for m, p, a, t, g in ACTIONS]


def note(request: Request, action: str, target_type: str = "", target_id="", summary: str = "", actor=None) -> None:
    """Describe this request for the audit log (better than the generic name). `actor` = (id, role, name) when no
    one is logged in yet (login attempts)."""
    request.state.audit = {"action": action, "target_type": target_type, "target_id": str(target_id or ""),
                           "summary": summary[:300]}
    if actor is not None:
        request.state.audit_actor = actor


def _short_path(path: str) -> str:
    for prefix in ("/api/v1", "/api"):
        if path.startswith(prefix + "/"):
            return path[len(prefix):]
    return path


def describe(method: str, path: str, user_id: int | None = None) -> tuple[str, str, str]:
    """(action, target type, target id) for a request nobody described. "self" targets are the user doing it."""
    for m, rx, action, ttype, group in _COMPILED:
        if m != method:
            continue
        hit = rx.match(path)
        if hit:
            if group == "self":
                return action, ttype, str(user_id or "")
            return action, ttype, hit.group(group) if isinstance(group, int) else ""
    return f"{method} {path}", path.strip("/").split("/")[0] if path.strip("/") else "", ""


def _write(row: dict) -> None:
    try:
        with SessionLocal() as db:
            db.add(AuditEvent(**row))
            db.commit()
    except Exception:                      # never let the log break the app
        log.exception("Could not write the audit log")


class AuditMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if request.method not in MUTATING or not request.url.path.startswith("/api/"):
            return response
        path = _short_path(request.url.path)
        state = request.state
        noted = getattr(state, "audit", None)
        user = getattr(state, "user", None)
        if noted is None and (user is None or any(rx.match(path) for rx in SKIP)):
            return response
        if noted is None:
            action, ttype, tid = describe(request.method, path, user.id if user is not None else None)
            noted = {"action": action, "target_type": ttype, "target_id": tid, "summary": ""}
        if user is not None:
            actor = (user.id, user.role, user.email)
        else:
            actor = getattr(state, "audit_actor", (None, "", ""))
        row = {
            "at": utcnow(), "actor_id": actor[0], "actor_role": actor[1] or "", "actor_name": (actor[2] or "")[:200],
            "impersonator_id": getattr(state, "impersonator_id", None),
            "action": noted["action"][:80], "target_type": (noted.get("target_type") or "")[:20],
            "target_id": (noted.get("target_id") or "")[:60], "summary": noted.get("summary", "")[:300],
            "method": request.method, "path": path[:200], "status": response.status_code,
            "ip": ratelimit.client_ip(request)[:64],
        }
        await run_in_threadpool(_write, row)
        return response


def record(request: Request, action: str, target_type: str = "", target_id="", summary: str = "", status: int = 200) -> None:
    """Write a row now, for something sensitive that is only a read (downloading a database backup)."""
    user = getattr(request.state, "user", None)
    _write({"at": utcnow(), "actor_id": user.id if user else None, "actor_role": user.role if user else "",
            "actor_name": user.email if user else "", "impersonator_id": getattr(request.state, "impersonator_id", None),
            "action": action[:80], "target_type": target_type[:20], "target_id": str(target_id or "")[:60],
            "summary": summary[:300], "method": request.method, "path": _short_path(request.url.path)[:200],
            "status": status, "ip": ratelimit.client_ip(request)[:64]})


def prune() -> int:
    """Remove rows older than KEEP_DAYS. Run at start-up."""
    with SessionLocal() as db:
        n = db.query(AuditEvent).filter(AuditEvent.at < utcnow() - timedelta(days=KEEP_DAYS)).delete()
        db.commit()
        return n
