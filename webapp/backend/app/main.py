"""JALOTA - web API.

Run:  uvicorn app.main:app --host 0.0.0.0 --port 8000
API docs (try every endpoint in the browser): http://localhost:8000/docs
"""
import logging
import secrets
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import inspect, select, text
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import alerts, assistant as assistant_core, audit, config, mqtt_bridge, rollout
from .db import Base, SessionLocal, engine
from .models import User
from .routers import (admin, alerts_api, analytics, assistant, auth, device_api, devices, firmware, firmware_library, insights, issues,
                      public, rollouts, stats, usb, users)
from .security import hash_secret


def add_missing_columns() -> None:
    """create_all() makes new tables but never changes existing ones.
    Add any column the models gained since the database was made (all new columns are nullable)."""
    insp = inspect(engine)
    existing_tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                col_type = col.type.compile(dialect=engine.dialect)
                conn.execute(text(f'ALTER TABLE {table.name} ADD COLUMN {col.name} {col_type}'))


def check_secrets() -> None:
    """Refuse to start with a known signing secret (see config.ALLOW_INSECURE_DEFAULTS)."""
    if config.weak_jwt_secret() and not config.ALLOW_INSECURE_DEFAULTS:
        raise RuntimeError("JWT_SECRET is missing, an example value, or shorter than 24 characters. Set a long random JWT_SECRET in .env "
                           "(for a trial on your own computer only: ALLOW_INSECURE_DEFAULTS=1).")


def create_first_developer() -> None:
    """On first start, make the developer account from ADMIN_EMAIL / ADMIN_PASSWORD."""
    with SessionLocal() as db:
        if db.scalars(select(User).where(User.role == "developer")).first() is None:
            if config.weak_admin_password() and not config.ALLOW_INSECURE_DEFAULTS:
                raise RuntimeError("There is no developer account yet, and ADMIN_EMAIL / ADMIN_PASSWORD in .env are example values. "
                                   "Set your own email and a strong password (for a trial on your own computer only: ALLOW_INSECURE_DEFAULTS=1).")
            db.add(User(
                email=config.ADMIN_EMAIL.lower(), password_hash=hash_secret(config.ADMIN_PASSWORD),
                name="Developer", role="developer",
            ))
            db.commit()


def create_first_admin() -> None:
    """Make the first Admin from FIRST_ADMIN_EMAIL / FIRST_ADMIN_PASSWORD when there is no admin yet (both must be set).
    Otherwise create one with `python create_admin.py`."""
    if not (config.FIRST_ADMIN_EMAIL and config.FIRST_ADMIN_PASSWORD):
        return
    with SessionLocal() as db:
        if db.scalars(select(User).where(User.role == "admin")).first() is not None:
            return
        email = config.FIRST_ADMIN_EMAIL.strip().lower()
        existing = db.scalars(select(User).where(User.email == email)).first()
        if existing is not None:
            log.warning("FIRST_ADMIN_EMAIL %s already belongs to a %s account; no admin was made", email, existing.role)
            return
        db.add(User(email=email, password_hash=hash_secret(config.FIRST_ADMIN_PASSWORD), name="Admin", role="admin"))
        db.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    check_secrets()
    Base.metadata.create_all(engine)
    add_missing_columns()
    create_first_developer()
    create_first_admin()
    audit.prune()           # the audit log keeps about 13 months
    with SessionLocal() as db:
        firmware.ensure_builtin_templates(db)  # version 1 reference code into the firmware library
    mqtt_bridge.start()  # does nothing unless MQTT_HOST is set
    alerts.start()       # sends alert notifications, checks for controllers that went offline
    rollout.start()      # moves step-by-step firmware updates along every minute
    threading.Thread(target=assistant_core.warm_up, daemon=True).start()     # loads the local AI model in the background
    yield
    rollout.stop_loop()
    alerts.stop()
    mqtt_bridge.stop()


API_DESCRIPTION = """
REST API of the water level controller web app. Everything is under **/api/v1**.

* **Login**: `POST /api/v1/auth/login` gives an access token (send it as `Authorization: Bearer <token>`) and a refresh
  token. When the access token runs out, `POST /api/v1/auth/refresh` gives a new one; `POST /api/v1/auth/logout` ends the login.
* **Lists** take `?limit=` and `?offset=`; the total number of matches is in the `X-Total-Count` header.
* **Errors** are JSON: `{"detail": "what went wrong", "code": "not_found", "status": 404}`.
* The old paths without `/v1` (`/api/devices` ...) still work, because controllers already in the field call
  `/api/device/report`. They are not listed here.
"""

app = FastAPI(title="JALOTA API", version="0.7.0", description=API_DESCRIPTION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    # The website on this computer, whatever port Vite picked (5173, or 5174 when 5173 is busy)
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "Retry-After"],
)
app.add_middleware(audit.AuditMiddleware)     # who changed what (any login); the admin reads it under Audit log

API_V1 = "/api/v1"
ROUTERS = (auth, users, devices, device_api, issues, stats, analytics, rollouts, firmware, firmware_library, usb, alerts_api,
           insights, admin, public, assistant)
for r in ROUTERS:
    app.include_router(r.router, prefix=API_V1)
    # Old paths (no version): motor controllers already installed call /api/device/report, older copies of the web app
    # call /api/..., so these stay. Hidden from /docs.
    app.include_router(r.router, prefix="/api", include_in_schema=False)


@app.get(f"{API_V1}/health", tags=["status"])
def health():
    return {"ok": True}


app.get("/api/health", include_in_schema=False)(health)


# ---------- errors: one shape for every failure ----------

log = logging.getLogger("uvicorn.error")
ERROR_CODES = {
    400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed",
    409: "conflict", 413: "too_large", 422: "validation_error", 429: "too_many_requests", 500: "server_error",
    501: "not_implemented", 502: "bad_gateway", 503: "unavailable", 504: "timeout",
}


def error_body(status_code: int, detail, **extra) -> dict:
    """{"detail": <message for people>, "code": <short name for programs>, "status": <HTTP status>}"""
    return {"detail": detail, "code": ERROR_CODES.get(status_code, "error"), "status": status_code, **extra}


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException):
    return JSONResponse(error_body(exc.status_code, exc.detail), status_code=exc.status_code,
                        headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    """A readable message plus the list of fields. (FastAPI's own reply also echoes what was sent, which for a
    login would include the password.)"""
    fields = []
    for e in exc.errors():
        name = ".".join(str(p) for p in e.get("loc", ()) if p not in ("body", "query", "path", "header")) or "request"
        fields.append({"field": name, "message": str(e.get("msg", "")).removeprefix("Value error, ")})
    detail = ", ".join(f"{f['field']}: {f['message']}" for f in fields) or "The request is not valid"
    return JSONResponse(error_body(422, detail, errors=fields), status_code=422)


@app.exception_handler(Exception)
async def crash(request: Request, exc: Exception):
    """Anything not planned for: log it with a reference, tell the caller only the reference."""
    ref = secrets.token_hex(4)
    log.error("Unhandled error [%s] %s %s", ref, request.method, request.url.path, exc_info=exc)
    return JSONResponse(error_body(500, f"Something went wrong on the server. Reference {ref}.", reference=ref),
                        status_code=500)
