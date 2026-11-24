"""Firmware library (Developer login): every version of the sensor and motor controller source code.

Upload an improved .ino here instead of editing files on the server. One version per device type is
"active": new builds start from it. Older versions stay for reference, comparison and rollback.
A test build checks that a version compiles (and warms up the build cache so real builds are quick).
"""
import difflib
import os
import re
import shutil
import threading
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import SessionLocal, get_db
from ..deps import require_roles
from ..models import FirmwareBuild, FirmwareTemplate, User
from ..schemas import FirmwareTemplateIn
from .firmware import PREFIX, base_dir, build_base, code_sha, ensure_builtin_templates, fw_version

router = APIRouter(prefix="/firmware/templates", tags=["firmware library"])
developer_only = require_roles("developer")
NAMES = {"sensor": "sensor node", "motor": "motor controller"}


def _summary(db: Session, t: FirmwareTemplate) -> dict:
    by = db.get(User, t.created_by_id) if t.created_by_id else None
    builds = db.scalar(select(func.count()).select_from(FirmwareBuild).where(FirmwareBuild.template_id == t.id))
    defines = len(re.findall(r"^\s*#define\s+", t.code, re.MULTILINE))
    return {
        "id": t.id, "kind": t.kind, "version": t.version, "filename": t.filename, "notes": t.notes,
        "source": t.source, "is_active": t.is_active, "created_at": t.created_at,
        "created_by": (by.name or by.email) if by else "Project folder",
        "lines": t.code.count("\n") + 1, "size": len(t.code.encode("utf-8")), "defines": defines,
        "builds": builds, "check_status": t.check_status or "", "check_message": (t.check_message or "")[-3000:],
    }


def _get(db: Session, template_id: int) -> FirmwareTemplate:
    t = db.get(FirmwareTemplate, template_id)
    if t is None:
        raise HTTPException(404, "Firmware version not found")
    return t


def validate_code(kind: str, code: str) -> list[str]:
    """Problems that would stop the web app from using this code (empty list = fine)."""
    problems = []
    if not re.search(r'#define\s+DEVICE_ID\s+"[^"]*"', code):
        problems.append('It needs the line  #define DEVICE_ID ""  (the app fills in each board\'s ID there).')
    if not fw_version(code):
        problems.append('It needs a version line such as  #define FW_VERSION "0.2.0".')
    if not re.search(r"\bvoid\s+setup\s*\(", code) or not re.search(r"\bvoid\s+loop\s*\(", code):
        problems.append("It has no setup() and loop(): is this an Arduino sketch?")
    other = "motor" if kind == "sensor" else "sensor"
    if f'"{PREFIX[other]}%' in code and f'"{PREFIX[kind]}%' not in code:
        problems.append(f"This looks like {NAMES[other]} code (it makes {PREFIX[other]} IDs), not {NAMES[kind]} code.")
    return problems


# ---------- test build in the background ----------
_checking: set[int] = set()


def _run_check(template_id: int) -> None:
    with SessionLocal() as db:
        t = db.get(FirmwareTemplate, template_id)
        if t is None:
            return
        kind, code = t.kind, t.code
    # The test build is this version's base build: once it passes, every board build is a quick ID patch
    from .. import fastbuild
    key = f"template-{template_id}"
    ok, log, secs = build_base(kind, code, template_id, key)
    fastbuild.clear(key)
    with SessionLocal() as db:
        t = db.get(FirmwareTemplate, template_id)
        if t is not None:
            t.check_status = "ok" if ok else "failed"
            t.check_message = (f"Test build OK in {secs:.0f} s\n" if ok else "") + log[-3000:]
            db.commit()
    _checking.discard(template_id)


def start_check(db: Session, t: FirmwareTemplate) -> None:
    if t.id in _checking or os.getenv("FIRMWARE_AUTO_CHECK", "1") == "0":  # tests switch it off
        return
    _checking.add(t.id)
    t.check_status, t.check_message = "running", ""
    db.commit()
    threading.Thread(target=_run_check, args=(t.id,), daemon=True).start()


# ---------- endpoints ----------

@router.get("")
def list_templates(kind: str | None = None, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    ensure_builtin_templates(db)
    # A test build marked running that this server isn't doing was cut off by a restart
    for t in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.check_status == "running")):
        if t.id not in _checking:
            t.check_status, t.check_message = "", "The last test build was stopped by a server restart."
    db.commit()
    q = select(FirmwareTemplate).order_by(FirmwareTemplate.kind, FirmwareTemplate.id.desc())
    if kind:
        q = q.where(FirmwareTemplate.kind == kind)
    return [_summary(db, t) for t in db.scalars(q)]


@router.get("/{template_id}/code", response_class=PlainTextResponse)
def template_code(template_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    return _get(db, template_id).code


@router.get("/{template_id}/diff")
def template_diff(template_id: int, against: int | None = None, _user: User = Depends(developer_only),
                  db: Session = Depends(get_db)):
    """Line-by-line changes from another version (default: the active one) to this one."""
    t = _get(db, template_id)
    base = _get(db, against) if against else db.scalars(
        select(FirmwareTemplate).where(FirmwareTemplate.kind == t.kind, FirmwareTemplate.is_active)).first()
    if base is None:
        raise HTTPException(404, "Nothing to compare with")
    a, b = base.code.splitlines(), t.code.splitlines()
    diff = list(difflib.unified_diff(a, b, f"v{base.version}", f"v{t.version}", n=2, lineterm=""))
    added = sum(1 for line in diff if line.startswith("+") and not line.startswith("+++"))
    removed = sum(1 for line in diff if line.startswith("-") and not line.startswith("---"))
    return {"from": {"id": base.id, "version": base.version}, "to": {"id": t.id, "version": t.version},
            "added": added, "removed": removed, "lines": diff[:3000], "truncated": len(diff) > 3000}


@router.post("", status_code=201)
def upload(body: FirmwareTemplateIn, user: User = Depends(developer_only), db: Session = Depends(get_db)):
    code = body.code.replace("\r\n", "\n")
    problems = validate_code(body.kind, code)
    if problems:
        raise HTTPException(400, " ".join(problems))
    sha = code_sha(code)
    same = db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == body.kind, FirmwareTemplate.sha == sha)).first()
    if same:
        raise HTTPException(409, f"This exact code is already in the library as version {same.version}.")
    version = fw_version(code)
    clash = db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == body.kind,
                                                      FirmwareTemplate.version == version)).first()
    if clash:
        raise HTTPException(409, f'Version {version} already exists with different code. Raise FW_VERSION in the '
                                 f'code (for example "{_next_version(version)}") so boards can tell the versions apart.')
    t = FirmwareTemplate(kind=body.kind, version=version, filename=Path(body.filename).name[:120] if body.filename else "",
                         notes=body.notes.strip(), code=code, sha=sha, source="upload", created_by_id=user.id)
    db.add(t)
    db.flush()
    if body.activate:
        _activate(db, t)
    db.commit()
    db.refresh(t)
    start_check(db, t)  # test build right away: shows problems early and warms the cache
    return _summary(db, t)


def _next_version(v: str) -> str:
    parts = v.split(".")
    if parts and parts[-1].isdigit():
        parts[-1] = str(int(parts[-1]) + 1)
        return ".".join(parts)
    return v + ".1"


def _activate(db: Session, t: FirmwareTemplate) -> None:
    for other in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == t.kind, FirmwareTemplate.is_active)):
        other.is_active = False
    t.is_active = True


@router.post("/{template_id}/activate")
def activate(template_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    t = _get(db, template_id)
    _activate(db, t)
    db.commit()
    if t.check_status != "ok":
        start_check(db, t)
    return _summary(db, t)


@router.post("/{template_id}/check")
def check(template_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Start a test build of this version (runs in the background; the list shows the result)."""
    t = _get(db, template_id)
    start_check(db, t)
    return _summary(db, t)


@router.delete("/{template_id}", status_code=204)
def delete(template_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Delete any version except the last one of its device type.
    Deleting the active version makes the newest remaining one active. Boards built from the version keep
    their build records (with the firmware version number); only the link to the library entry goes."""
    t = _get(db, template_id)
    if template_id in _checking:
        raise HTTPException(409, "A test build of this version is running. Try again when it has finished.")
    others = db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == t.kind, FirmwareTemplate.id != t.id)
                        .order_by(FirmwareTemplate.id.desc())).all()
    if not others:
        raise HTTPException(400, f"This is the only {NAMES[t.kind]} version. Upload another one before deleting it.")
    if t.is_active:
        _activate(db, others[0])
    for b in db.scalars(select(FirmwareBuild).where(FirmwareBuild.template_id == t.id)):
        b.template_id = None
    db.delete(t)
    db.commit()
    shutil.rmtree(base_dir(template_id), ignore_errors=True)
