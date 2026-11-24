"""Developer login: generate code and firmware for a device ID, and record the upload to the PCB.

Flow: pick device type + device ID -> code generated from the active firmware library version (.ino) with the
ID filled in -> compiled to firmware with Arduino CLI -> uploaded over USB (from this PC's server, or from the
browser) or flashed by hand -> device saved as "Programmed - not assigned" for a technician.
"""
import hashlib
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path

import secrets
import socket

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config, fastbuild, fwpatch
from ..db import SessionLocal, get_db
from ..deps import Page, page_params, paginate, require_roles
from ..models import Device, FirmwareBuild, FirmwareTemplate, User, utcnow
from ..schemas import FirmwareBuildOut, FirmwareCodeIn, FirmwareGenerateIn, FirmwareResultIn, OtaBulkIn, UsbPortIn

router = APIRouter(prefix="/firmware", tags=["developer firmware"])

SKETCH = {"sensor": "sensor_node", "motor": "motor_controller"}
PREFIX = {"sensor": "SN-", "motor": "MC-"}
BUILD_ROOT = Path(__file__).resolve().parents[2] / "firmware_builds"
COMPILE_TIMEOUT_S = 3600  # the very first ESP32 build compiles the whole core: 15-30 min on this PC

developer_only = require_roles("developer")

# One build at a time per device type: they share a build folder, which is what makes later builds fast
_build_locks = {k: threading.Lock() for k in SKETCH}


# ---------- source code (firmware library) ----------

def code_sha(code: str) -> str:
    return hashlib.sha256(code.replace("\r\n", "\n").encode("utf-8")).hexdigest()


def fw_version(code: str) -> str:
    m = re.search(r'#define\s+FW_VERSION\s+"([^"]*)"', code)
    return m.group(1) if m else ""


def ensure_builtin_templates(db: Session) -> None:
    """First start: put the version 1 reference sketches (from FIRMWARE_DIR) into the firmware library."""
    for kind, sketch in SKETCH.items():
        if db.scalars(select(FirmwareTemplate.id).where(FirmwareTemplate.kind == kind)).first():
            continue
        path = Path(config.FIRMWARE_DIR) / sketch / f"{sketch}.ino"
        if not path.exists():
            continue
        code = path.read_text(encoding="utf-8")
        db.add(FirmwareTemplate(
            kind=kind, version=fw_version(code) or "1", filename=path.name, code=code, sha=code_sha(code),
            source="built-in", is_active=True, notes="Version 1 reference code (imported from the project folder).",
        ))
    db.commit()


def get_template(db: Session, kind: str, template_id: int | None = None) -> FirmwareTemplate:
    if template_id:
        t = db.get(FirmwareTemplate, template_id)
        if t is None or t.kind != kind:
            raise HTTPException(404, "That firmware version doesn't exist for this device type")
        return t
    ensure_builtin_templates(db)
    t = db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == kind, FirmwareTemplate.is_active)).first()
    if t is None:
        raise HTTPException(500, f"No active {kind} firmware in the library. Upload one on the Firmware library page.")
    return t


def fill_device_id(code: str, device_id: str) -> str:
    new, n = re.subn(r'(#define\s+DEVICE_ID\s+)"[^"]*"', rf'\g<1>"{device_id}"', code, count=1)
    if n != 1:
        raise HTTPException(400, 'This firmware has no #define DEVICE_ID "" line')
    return new


def build_source(db: Session, b: FirmwareBuild) -> str:
    """The code to build: the developer's edited version, or the library version with the ID filled in."""
    if b.code:
        return b.code
    return fill_device_id(get_template(db, b.kind, b.template_id).code, b.device_id)


# ---------- compiling ----------

def _cli() -> str | None:
    return shutil.which(config.ARDUINO_CLI)


def compile_code(kind: str, code: str, out_dir: Path, key: str | None = None) -> tuple[bool, str, float]:
    """Compile in this type's fixed sketch + build folder, then copy the firmware files to out_dir.
    Uses the quick path (saved compiler commands, about 1-3 min) when a recipe exists, else a full
    arduino-cli build with --verbose (which saves the recipe for next time). Returns (ok, log, seconds)."""
    cli = _cli()
    if not cli:
        return False, "Arduino CLI is not installed on the server (see README).", 0.0
    sketch = SKETCH[kind]
    sketch_dir = BUILD_ROOT / f"sketch-{kind}" / sketch
    build_path = BUILD_ROOT / f"cache-{kind}"
    export_dir = BUILD_ROOT / f"export-{kind}"
    lock = _build_locks[kind]
    if not lock.acquire(blocking=False):  # only say "waiting" when something really is in the way
        fastbuild.set_phase(key, "Waiting for another build of this device type to finish")
        if not lock.acquire(timeout=COMPILE_TIMEOUT_S):
            return False, "Another build of this device type is still running.", 0.0
    start = time.monotonic()
    try:
        sketch_dir.mkdir(parents=True, exist_ok=True)
        ino = sketch_dir / f"{sketch}.ino"
        if not ino.exists() or ino.read_text(encoding="utf-8") != code:
            ino.write_text(code, encoding="utf-8")
        shutil.rmtree(out_dir, ignore_errors=True)

        # 1. Quick path: re-run the saved compile / link / image commands
        recipe = fastbuild.load_recipe(build_path)
        quick_log = ""
        if recipe and not recipe.get("complete", True):
            # Only the compile command is known: catch C++ errors now instead of after a long full build
            state, out = fastbuild.check_compile(recipe, code, str(ino), key)
            if state == "error":
                errors = [l for l in out.splitlines() if re.search(r"error|note:", l, re.I)]
                return False, "Quick check found errors in the code (no full build was needed to find them):\n" + \
                    "\n".join(errors[-40:] or out.splitlines()[-40:]), time.monotonic() - start
            recipe = None
        if recipe:
            app = Path(recipe["app"])
            before = app.stat().st_mtime if app.exists() else 0
            ok, quick_log = fastbuild.replay(recipe, code, str(ino), key)
            if ok and app.exists() and app.stat().st_mtime > before:
                out_dir.mkdir(parents=True)
                for part in ("", ".bootloader", ".partitions"):
                    f = build_path / f"{sketch}.ino{part}.bin"
                    if f.exists():
                        shutil.copy2(f, out_dir / f.name)
                good, check = fwpatch.verify_image(out_dir / f"{sketch}.ino.bin")
                if good:
                    return True, "Quick build (saved compiler commands)\n" + quick_log[-2000:], time.monotonic() - start
                quick_log += "\n" + check
            # Didn't fit (new library, changed settings, compile error): do the full build below
            quick_log = "Quick build didn't work, so a full build ran:\n" + quick_log[-1500:] + "\n\n"

        # 2. Full build (slow on this PC), recording the commands for next time
        shutil.rmtree(export_dir, ignore_errors=True)
        code_, lines = fastbuild.run_full(
            [cli, "compile", "--verbose", "--fqbn", config.ARDUINO_FQBN, "--export-binaries", "--output-dir", str(export_dir),
             "--build-path", str(build_path), str(sketch_dir)], key, COMPILE_TIMEOUT_S)
        log = quick_log + "\n".join(l for l in lines if not l.startswith('"') and not l.startswith("C:\\"))[-6000:]
        app_bin = export_dir / f"{sketch}.ino.bin"
        if code_ != 0 or not app_bin.exists():
            # keep the compile command anyway, so the next (fixed) code is checked in a minute or two
            fastbuild.record_recipe(lines, sketch, build_path)
            # show the compiler's error lines first, not the verbose noise
            errors = [l for l in lines if "error" in l.lower() or "fatal" in l.lower()]
            return False, ("\n".join(errors[-40:]) + "\n\n" + log[-2500:]).strip(), time.monotonic() - start
        fastbuild.record_recipe(lines, sketch, build_path)
        out_dir.mkdir(parents=True)
        for f in export_dir.glob(f"{sketch}.ino*.bin"):
            shutil.copy2(f, out_dir / f.name)
        return True, log, time.monotonic() - start
    finally:
        lock.release()


# ---------- base builds: compile a library version once, then only patch in each board's ID ----------

def base_dir(template_id: int) -> Path:
    return BUILD_ROOT / f"base-{template_id}"


def base_ready(kind: str, template_id: int) -> bool:
    return (base_dir(template_id) / f"{SKETCH[kind]}.ino.bin").exists()


_base_locks: dict[int, threading.Lock] = {}
_base_guard = threading.Lock()


def build_base(kind: str, template_code: str, template_id: int, key: str | None = None) -> tuple[bool, str, float]:
    """Compile a library version once, with the placeholder ID. If that build is already running (the
    test build that starts on upload), wait for it instead of compiling the same thing twice."""
    with _base_guard:
        lock = _base_locks.setdefault(template_id, threading.Lock())
    if not lock.acquire(blocking=False):
        fastbuild.set_phase(key, "Waiting for this version's test build, already running")
        lock.acquire()
    try:
        if base_ready(kind, template_id):
            return True, "Base build already done", 0.0
        return compile_code(kind, fill_device_id(template_code, fwpatch.PLACEHOLDER), base_dir(template_id), key)
    finally:
        lock.release()


def make_from_base(kind: str, template_id: int, device_id: str, out_dir: Path) -> tuple[bool, str]:
    """Board firmware in about a second: the base image with this board's ID, checked by esptool."""
    sketch = SKETCH[kind]
    base = base_dir(template_id)
    try:
        app = fwpatch.set_device_id((base / f"{sketch}.ino.bin").read_bytes(), device_id)
    except (OSError, fwpatch.PatchError) as e:
        return False, f"Couldn't patch the base build: {e}"
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True)
    app_path = out_dir / f"{sketch}.ino.bin"
    app_path.write_bytes(app)
    ok, log = fwpatch.verify_image(app_path)
    if not ok:
        shutil.rmtree(out_dir, ignore_errors=True)
        return False, "The patched image did not pass esptool's check, so it was not used.\n" + log[-1500:]
    for part in ("bootloader", "partitions"):
        src = base / f"{sketch}.ino.{part}.bin"
        if src.exists():
            shutil.copy2(src, out_dir / src.name)
    boot = 0x1000 if config.ARDUINO_FQBN.endswith(":esp32") else 0x0
    parts = [(boot, out_dir / f"{sketch}.ino.bootloader.bin"), (0x8000, out_dir / f"{sketch}.ino.partitions.bin"),
             (0xE000, _boot_app0()), (0x10000, app_path)]
    if all(p and Path(p).exists() for _, p in parts):
        fwpatch.merge_full_image(parts, out_dir / f"{sketch}.ino.merged.bin")
    return True, log


# ---------- flashing layout ----------

def _boot_app0() -> Path | None:
    """boot_app0.bin from the ESP32 core (tells the bootloader which app slot to start)."""
    root = Path(os.getenv("LOCALAPPDATA", "")) / "Arduino15/packages/esp32/hardware/esp32"
    found = sorted(root.glob("*/tools/partitions/boot_app0.bin"))
    return found[-1] if found else None


def flash_parts(b: FirmwareBuild) -> list[dict]:
    """The files to write and where, the same way Arduino IDE uploads. The settings area (NVS, 0x9000) is
    not touched, so a re-flash keeps the board's saved tank height, offset, network and Wi-Fi."""
    if not (b.bin_path and Path(b.bin_path).exists()):
        return []
    out = Path(b.bin_path).parent
    sketch = SKETCH[b.kind]
    boot_addr = 0x1000 if config.ARDUINO_FQBN.endswith(":esp32") else 0x0
    parts = [
        ("bootloader", boot_addr, out / f"{sketch}.ino.bootloader.bin"),
        ("partitions", 0x8000, out / f"{sketch}.ino.partitions.bin"),
        ("boot_app0", 0xE000, _boot_app0()),
        ("app", 0x10000, out / f"{sketch}.ino.bin"),
    ]
    return [{"part": n, "address": a, "path": str(p), "size": p.stat().st_size} for n, a, p in parts if p and p.exists()]


def _out(b: FirmwareBuild, db: Session | None = None) -> dict:
    out = FirmwareBuildOut.model_validate(b).model_dump()
    out["has_bin"] = bool(b.bin_path and Path(b.bin_path).exists())
    out["edited"] = bool(b.code)
    out["parts"] = [{k: p[k] for k in ("part", "address", "size")} for p in flash_parts(b)]
    out["flash_address"] = 0x10000  # the app; the full layout is in "parts"
    if db is not None and b.template_id:
        t = db.get(FirmwareTemplate, b.template_id)
        out["template_version"] = t.version if t else ""
    return out


def _get_build(db: Session, build_id: int) -> FirmwareBuild:
    b = db.get(FirmwareBuild, build_id)
    if b is None:
        raise HTTPException(404, "Build not found")
    return b


# ---------- endpoints ----------

@router.get("/status")
def status(_user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Whether this server can compile, and which firmware versions are active."""
    cli = _cli()
    version = ""
    if cli:
        try:
            version = subprocess.run([cli, "version"], capture_output=True, text=True, timeout=20).stdout.strip()
        except Exception:  # noqa: BLE001 - any failure just means "not usable"
            cli = None
    ensure_builtin_templates(db)
    active = {t.kind: t.version for t in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.is_active))}
    actives = {t.kind: t for t in db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.is_active))}
    warm = {k: bool(k in actives and base_ready(k, actives[k].id)) for k in SKETCH}
    return {"arduino_cli": bool(cli), "arduino_cli_version": version, "fqbn": config.ARDUINO_FQBN,
            "templates": {k: k in active for k in SKETCH}, "active_versions": active, "warm": warm}


@router.get("/next-id")
def next_id(kind: str, user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Next free sequential ID (MC-000001, SN-000002 ...) for boards whose chip ID can't be read."""
    if kind not in PREFIX:
        raise HTTPException(400, "kind must be sensor or motor")
    prefix = PREFIX[kind]
    used = set(db.scalars(select(Device.device_id).where(Device.device_id.like(f"{prefix}%"))).all())
    used |= set(db.scalars(select(FirmwareBuild.device_id).where(FirmwareBuild.device_id.like(f"{prefix}%"))).all())
    n = 1
    while f"{prefix}{n:06d}" in used:
        n += 1
    return {"device_id": f"{prefix}{n:06d}"}


def _new_build(db: Session, user: User, kind: str, device_id: str, template_id: int | None) -> dict:
    t = get_template(db, kind, template_id)
    code = fill_device_id(t.code, device_id)
    b = FirmwareBuild(device_id=device_id, kind=kind, fw_version=fw_version(code), template_id=t.id, created_by_id=user.id)
    db.add(b)
    db.commit()
    db.refresh(b)
    return {"build": _out(b, db), "code": code, "filename": f"{SKETCH[kind]}.ino"}


@router.post("/generate")
def generate(body: FirmwareGenerateIn, user: User = Depends(developer_only), db: Session = Depends(get_db)):
    device_id = body.device_id.upper()
    if not device_id.startswith(PREFIX[body.kind]):
        raise HTTPException(400, f"A {body.kind} ID starts with {PREFIX[body.kind]}")
    existing = db.scalars(select(Device).where(Device.device_id == device_id)).first()
    if existing is not None and existing.owner_id is not None:
        owner = db.get(User, existing.owner_id)
        who = (owner.name or owner.email) if owner else "a user"
        raise HTTPException(
            409,
            f"{device_id} is registered to {who}. Re-flash it to update its firmware (it stays with {who}), "
            f"or to program it as a new board, a technician first deletes it from {who} (Technician login → My users → {who}).",
        )
    return _new_build(db, user, body.kind, device_id, body.template_id)


@router.post("/reflash/{device_id}")
def reflash(device_id: str, template_id: int | None = None, user: User = Depends(developer_only),
            db: Session = Depends(get_db)):
    """New build for a device that already exists (assigned or not), e.g. for a firmware update."""
    device_id = device_id.upper()
    kind = "motor" if device_id.startswith("MC-") else "sensor" if device_id.startswith("SN-") else None
    if kind is None:
        raise HTTPException(400, "Unknown device ID")
    return _new_build(db, user, kind, device_id, template_id)


@router.get("/builds")
def list_builds(response: Response, page: Page = Depends(page_params(default=200, maximum=500)),
                _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    builds = paginate(db, select(FirmwareBuild).order_by(FirmwareBuild.id.desc()), page, response)
    return [_out(b, db) for b in builds]


@router.get("/builds/{build_id}/code", response_class=PlainTextResponse)
def build_code(build_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    return build_source(db, _get_build(db, build_id))


@router.put("/builds/{build_id}/code")
def save_code(build_id: int, body: FirmwareCodeIn, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Save the developer's edits (pins, settings ...). Any earlier firmware no longer matches, so it is dropped."""
    b = _get_build(db, build_id)
    m = re.search(r'#define\s+DEVICE_ID\s+"([^"]*)"', body.code)
    if not m or m.group(1).upper() != b.device_id:
        raise HTTPException(400, f'Keep the line #define DEVICE_ID "{b.device_id}" in the code')
    b.code = body.code
    b.fw_version = fw_version(body.code) or b.fw_version
    b.bin_path = None
    b.status, b.message = "generated", ""
    db.commit()
    return _out(b, db)


@router.post("/builds/{build_id}/compile")
def compile_build(build_id: int, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    b = _get_build(db, build_id)
    if not _cli():
        b.status, b.message = "compile_failed", "Arduino CLI is not installed on the server (see README)."
        db.commit()
        raise HTTPException(503, b.message)
    out_dir = BUILD_ROOT / str(b.id) / "out"
    kind, device_id, edited = b.kind, b.device_id, bool(b.code)
    t = get_template(db, b.kind, b.template_id)
    tid, tversion, tcode = t.id, t.version, t.code
    code = build_source(db, b)
    db.commit()  # release the database while the compiler runs
    start = time.monotonic()
    how = ""
    key = f"build-{build_id}"
    fastbuild.clear(key)
    if edited:
        # Changed code: it has to be compiled (quick path if possible)
        ok, log, _ = compile_code(kind, code, out_dir, key)
        how = "your edited code compiled" + (" (quick build)" if log.startswith("Quick build") else " (full build)")
    else:
        ok, log = True, ""
        if not base_ready(kind, tid):
            # First board of this library version: compile it once (slow), every later board is quick
            ok, log, _ = build_base(kind, tcode, tid, key)
            with SessionLocal() as s2:
                tt = s2.get(FirmwareTemplate, tid)
                if tt is not None:
                    tt.check_status, tt.check_message = ("ok" if ok else "failed"), log[-3000:]
                    s2.commit()
            how = f"base build of v{tversion} made now (one time), then ID added"
        else:
            how = f"from the v{tversion} base build, ID added and image checked"
        if ok:
            fastbuild.set_phase(key, "Adding this board's ID and checking the image")
            ok, plog = make_from_base(kind, tid, device_id, out_dir)
            log = (log + "\n" + plog).strip()
    secs = time.monotonic() - start
    fastbuild.clear(key)
    b = _get_build(db, build_id)
    if not ok:
        b.status, b.message = "compile_failed", log[-4000:]
        db.commit()
        raise HTTPException(500, "Build failed. See the build log.")
    b.bin_path = str(out_dir / f"{SKETCH[kind]}.ino.bin")
    b.status, b.message = "compiled", f"Built in {secs:.0f} s ({how})\n{log[-1500:]}"
    db.commit()
    out = _out(b, db)
    out["seconds"] = round(secs)
    out["how"] = how
    return out


@router.get("/progress")
def build_progress(build: int | None = None, template: int | None = None, _user: User = Depends(developer_only)):
    """What a running build is doing right now (for the page): phase, elapsed seconds, phases so far."""
    return {"build": fastbuild.progress(f"build-{build}") if build else None,
            "template": fastbuild.progress(f"template-{template}") if template else None}


@router.get("/builds/{build_id}/bin")
def build_bin(build_id: int, part: str = "app", _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """One firmware file. part = app / bootloader / partitions / boot_app0, or "merged" for one full-flash image
    (writes the whole 4 MB, settings included, at 0x0: only for blank boards)."""
    b = _get_build(db, build_id)
    if part == "merged":
        p = Path(b.bin_path).with_name(f"{SKETCH[b.kind]}.ino.merged.bin") if b.bin_path else None
        if not (p and p.exists()):
            raise HTTPException(404, "No full image for this build")
        return FileResponse(p, media_type="application/octet-stream", filename=f"{b.device_id}-{b.fw_version}-full.bin")
    found = next((p for p in flash_parts(b) if p["part"] == part), None)
    if found is None:
        raise HTTPException(404, "No firmware file for this build. Build it first.")
    name = f"{b.device_id}-{b.fw_version}.bin" if part == "app" else f"{b.device_id}-{part}.bin"
    return FileResponse(found["path"], media_type="application/octet-stream", filename=name)


@router.post("/builds/{build_id}/flash")
def flash_from_server(
    build_id: int, body: UsbPortIn, user: User = Depends(developer_only), db: Session = Depends(get_db),
):
    """Flash the built firmware through a USB port on the server PC (works from any browser on this PC)."""
    from .usb import port_lock, run_esptool
    b = _get_build(db, build_id)
    parts = flash_parts(b)
    if not any(p["part"] == "app" for p in parts):
        raise HTTPException(404, "No firmware file for this build. Build it first.")
    files = [x for p in parts for x in (hex(p["address"]), p["path"])]
    with port_lock(body.port):
        args = ["write-flash", "-z", *files]
        ok, log = run_esptool(["--chip", "esp32", "--port", body.port, "--baud", "460800", *args], timeout=240)
        if not ok and "busy" not in esptool_hint(log):
            # long or cheap USB cables often fail at high speed: try once more slowly
            ok, log2 = run_esptool(["--chip", "esp32", "--port", body.port, "--baud", "115200", *args], timeout=420)
            log = f"{log}\n--- retry at 115200 baud ---\n{log2}"
    message = f"USB on server {body.port}\n{log[-3000:]}"
    upload_result(build_id, FirmwareResultIn(ok=ok, message=message), user, db)
    if not ok:
        raise HTTPException(500, "Upload failed. " + esptool_hint(log))
    return _out(_get_build(db, build_id), db)


def esptool_hint(log: str) -> str:
    low = log.lower()
    if "could not open port" in low or "access is denied" in low or "permissionerror" in low:
        return "The port is busy: close Arduino Serial Monitor or any other program using it."
    if "failed to connect" in low or "no serial data" in low:
        return "The board didn't answer: hold BOOT, tap EN/RESET, release BOOT, then try again."
    return "See the log for details."


_esptool_hint = esptool_hint  # older name, used by the USB router


@router.post("/builds/{build_id}/verify")
def verify(build_id: int, body: UsbPortIn, _user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Ask the board on this PC's USB port which firmware it runs, and compare with this build:
    proves an upload (or a by-hand flash from Arduino IDE) really landed on the right board."""
    from .usb import _Board
    b = _get_build(db, build_id)
    data = None
    for _ in range(3):  # a freshly flashed board needs a few seconds to boot
        with _Board(body.port) as board:
            data = board.json(timeout=2.5)
        if data:
            break
        time.sleep(1.5)
    if not data:
        raise HTTPException(504, "The board didn't answer on " + body.port + ". Wait a few seconds after flashing, "
                                 "close Arduino Serial Monitor, and try again.")
    got_id, got_fw = str(data.get("deviceId", "")).upper(), str(data.get("fw", ""))
    kind = data.get("device")
    checks = [
        {"label": "Device ID", "expected": b.device_id, "found": got_id, "ok": got_id == b.device_id},
        {"label": "Firmware version", "expected": b.fw_version, "found": got_fw, "ok": got_fw == b.fw_version},
        {"label": "Device type", "expected": b.kind, "found": kind or "?", "ok": kind == b.kind},
    ]
    return {"ok": all(c["ok"] for c in checks), "checks": checks, "status": data}


@router.post("/builds/{build_id}/result")
def upload_result(
    build_id: int, body: FirmwareResultIn, user: User = Depends(developer_only), db: Session = Depends(get_db),
):
    """Upload finished (from this PC's USB, the browser, or flashed by hand). On success the device is saved
    as 'Programmed - not assigned'."""
    b = _get_build(db, build_id)
    b.status = "uploaded" if body.ok else "upload_failed"
    b.message = body.message[:4000]
    if body.ok:
        dev = db.scalars(select(Device).where(Device.device_id == b.device_id)).first()
        if dev is None:
            dev = Device(device_id=b.device_id, kind=b.kind, settings={}, status={})
            db.add(dev)
        dev.fw_version = b.fw_version
        dev.programmed_at = utcnow()
        dev.programmed_by_id = user.id
    db.commit()
    return _out(b, db)


# ---------- firmware update over Wi-Fi (motor controller 0.3.2+) ----------
OTA_MIN_FW = "0.3.2"
OTA_SLOT_BYTES = 0x140000          # one app slot in the ESP32 partition table the sketches are built with
OTA_LINK_S = 30 * 60               # how long a download link works
_ota_links: dict[str, dict] = {}   # token -> {"path", "md5", "device_id", "until"}


def fw_tuple(v: str | None) -> tuple:
    return tuple(int(x) if x.isdigit() else 0 for x in str(v or "0").split("."))


def _lan_ip() -> str:
    """This PC's address on the network (the controller downloads the firmware from it)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return socket.gethostbyname(socket.gethostname())


def ota_file(token: str) -> dict | None:
    """The firmware file behind a download link, while the link is valid."""
    now = time.time()
    for t in [t for t, v in _ota_links.items() if v["until"] < now]:
        _ota_links.pop(t, None)
    return _ota_links.get(token)


OTA_HTTPS_MIN_FW = "0.3.6"         # https download links (a hosted web app)
OTA_STEPS_MIN_FW = "0.3.6"         # reports "downloading", "on trial" and "confirmed" for the step tracker
OTA_ACTIVE = ("building", "sent", "received", "downloading", "installed")   # steps still moving
OTA_GIVE_UP_S = 15 * 60            # sent but never installed after this long: failed


def ota_base_url(request: Request) -> str:
    """Where controllers download updates: the hosted address (PUBLIC_URL), else this PC on the local network."""
    if config.PUBLIC_URL:
        return config.PUBLIC_URL
    return f"http://{_lan_ip()}:{request.url.port or 8000}"


def ota_blocker(db: Session, dev: Device | None, device_id: str, base_url: str) -> tuple[int, str] | None:
    """Why this controller can't be updated over Wi-Fi now: (HTTP status, reason), or None."""
    from .devices import as_aware, to_out
    from ..models import Command
    if not device_id.startswith(PREFIX["motor"]):
        return 400, "Only motor controllers have Wi-Fi. Sensor nodes are updated by USB."
    if dev is None or not dev.key_hash:
        return 404, f"{device_id} isn't linked to this web app yet (no server key), so it can't be updated over Wi-Fi."
    if not to_out(dev).online:
        return 409, f"{device_id} is offline. It has to be reporting over Wi-Fi to be updated."
    if fw_tuple(dev.fw_version) < fw_tuple(OTA_MIN_FW):
        return 409, (f"{device_id} runs firmware {dev.fw_version or '?'}. Updates over Wi-Fi need "
                     f"{OTA_MIN_FW} or newer: flash it by USB once (Re-flash), after that it updates over Wi-Fi.")
    if base_url.startswith("https://") and fw_tuple(dev.fw_version) < fw_tuple(OTA_HTTPS_MIN_FW):
        return 409, (f"{device_id} runs firmware {dev.fw_version}, which can only download over http (the local network). "
                     f"Update it to {OTA_HTTPS_MIN_FW} from this PC first (PUBLIC_URL empty), then it can update from {base_url}.")
    if (dev.status or {}).get("motor", {}).get("on"):
        return 409, "The motor is running. Stop it first: the controller restarts to install the update."
    busy = db.scalars(select(Command).where(Command.controller_id == device_id, Command.status.in_(("pending", "sent")),
                                            Command.text.like("OTA %"))).first()
    if busy is not None and (utcnow() - as_aware(busy.created_at)).total_seconds() < OTA_GIVE_UP_S:
        return 409, "An update is already on its way to this controller. Wait for it to finish."
    moving = db.scalars(select(FirmwareBuild).where(FirmwareBuild.device_id == device_id,
                                                    FirmwareBuild.ota_step.in_(("building",)))).first()
    if moving is not None and (utcnow() - as_aware(moving.updated_at)).total_seconds() < OTA_GIVE_UP_S:
        return 409, "An update for this controller is being built. Wait for it to finish."
    return None


def ota_send(db: Session, b: FirmwareBuild, user: User, base_url: str) -> int:
    """The build is compiled: make a one-time download link and queue the OTA command. Returns the command ID."""
    from .devices import queue_command
    data = Path(b.bin_path).read_bytes()
    if len(data) > OTA_SLOT_BYTES:
        b.status, b.ota_step = "upload_failed", "failed"
        b.message = f"Over Wi-Fi: the firmware ({len(data)} bytes) is too big for an update slot ({OTA_SLOT_BYTES} bytes)."
        db.commit()
        raise HTTPException(400, b.message)
    md5 = hashlib.md5(data).hexdigest()
    token = secrets.token_urlsafe(16)
    _ota_links[token] = {"path": b.bin_path, "md5": md5, "device_id": b.device_id, "until": time.time() + OTA_LINK_S}
    url = f"{base_url}/api/device/firmware/{token}"
    cmd = queue_command(db, b.device_id, f"OTA {url} {md5}", user)
    db.flush()
    b.status, b.ota_step = "ota_sent", "sent"
    b.message = f"Sent over Wi-Fi (command {cmd.id}). Download link: {url}"
    db.commit()
    return cmd.id


ROLLBACK_TEST_S = 13 * 60   # longer than the controller's 10 min trial (+ its restart and reconnect)


@router.post("/ota/{device_id}")
def ota_update(device_id: str, request: Request, template_id: int | None = None, test_rollback: bool = False,
               user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Update a motor controller over Wi-Fi: build its firmware (seconds once the version's base build exists),
    then send it an OTA command with a one-time download link and the MD5. The board refuses while its motor
    runs, and goes back to its old firmware by itself if the new one can't reach the web app."""
    device_id = device_id.upper()
    dev = db.scalars(select(Device).where(Device.device_id == device_id)).first()
    base_url = ota_base_url(request)
    block = ota_blocker(db, dev, device_id, base_url)
    if block:
        raise HTTPException(*block)
    if test_rollback and fw_tuple(dev.fw_version) < fw_tuple(OTA_STEPS_MIN_FW):
        raise HTTPException(409, f"A rollback test needs firmware {OTA_STEPS_MIN_FW} or newer on the controller first.")
    old_fw = dev.fw_version
    built = _new_build(db, user, "motor", device_id, template_id)
    b = _get_build(db, built["build"]["id"])
    b.ota_step, b.ota_from, b.message = "building", old_fw, "Building for an update over Wi-Fi"
    b.ota_test = test_rollback or None
    db.commit()
    try:
        compile_build(b.id, user, db)
    except HTTPException:
        b = _get_build(db, built["build"]["id"])
        b.ota_step = "failed"
        b.message = "Over Wi-Fi: the build failed. " + (b.message or "")
        db.commit()
        raise
    b = _get_build(db, built["build"]["id"])
    cmd_id = ota_send(db, b, user, base_url)
    return {"build": _out(b, db), "command_id": cmd_id, "version": b.fw_version}


def _ota_bulk_worker(jobs: list[tuple[int, str]], user_id: int, base_url: str) -> None:
    """Build and send each queued update in turn (in the background: each build takes a while)."""
    for build_id, device_id in jobs:
        with SessionLocal() as db:
            user = db.get(User, user_id)
            b = db.get(FirmwareBuild, build_id)
            if user is None or b is None or b.ota_step != "building":
                continue
            try:
                compile_build(build_id, user, db)
                b = _get_build(db, build_id)
                dev = db.scalars(select(Device).where(Device.device_id == device_id)).first()
                from .devices import to_out
                if dev is None or not to_out(dev).online or (dev.status or {}).get("motor", {}).get("on"):
                    b.ota_step, b.status = "failed", "upload_failed"
                    b.message = "Over Wi-Fi: not sent - by the time it was built the controller was " + \
                                ("offline." if dev is None or not to_out(dev).online else "running its motor.")
                    db.commit()
                    continue
                ota_send(db, b, user, base_url)
            except Exception as e:  # noqa: BLE001 - one controller's problem must not stop the others
                db.rollback()
                b = db.get(FirmwareBuild, build_id)
                if b is not None:
                    b.ota_step = "failed"
                    if b.status == "compile_failed":
                        b.message = "Over Wi-Fi: the build failed. " + (b.message or "")
                    else:
                        b.status = "upload_failed"
                        b.message = "Over Wi-Fi: " + (e.detail if isinstance(e, HTTPException) else str(e))[:3900]
                    db.commit()


@router.get("/ota-address")
def ota_address(request: Request, _user: User = Depends(developer_only)):
    """Where controllers will download updates from (for the Devices page)."""
    base = ota_base_url(request)
    return {"base_url": base, "public": bool(config.PUBLIC_URL), "https_min_fw": OTA_HTTPS_MIN_FW}


@router.post("/ota-bulk")
def ota_bulk(body: OtaBulkIn, request: Request, template_id: int | None = None,
             user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Update several controllers over Wi-Fi with the active (or chosen) version. Each is checked now; the ones
    that can be updated are built and sent one after the other in the background (their steps show on the
    Devices page). Returns what happened to each."""
    base_url = ota_base_url(request)
    results, jobs = [], []
    for raw in dict.fromkeys(d.strip().upper() for d in body.device_ids if d.strip()):
        dev = db.scalars(select(Device).where(Device.device_id == raw)).first()
        block = ota_blocker(db, dev, raw, base_url)
        if block:
            results.append({"device_id": raw, "ok": False, "message": block[1]})
            continue
        built = _new_build(db, user, "motor", raw, template_id)
        b = _get_build(db, built["build"]["id"])
        b.ota_step, b.ota_from, b.message = "building", dev.fw_version, "Waiting to be built for an update over Wi-Fi"
        db.commit()
        jobs.append((b.id, raw))
        results.append({"device_id": raw, "ok": True, "message": f"Queued: v{b.fw_version}", "version": b.fw_version})
    if jobs:
        threading.Thread(target=_ota_bulk_worker, args=(jobs, user.id, base_url), daemon=True,
                         name="ota-bulk").start()
    return {"queued": len(jobs), "results": results}


def ota_progress(db: Session, controller_id: str, fw: str, uptime_s: int,
                 last_cmd: int | None = None, ota=None) -> None:
    """Called with each controller report: move updates sent over Wi-Fi along their steps (the caller commits).
    sent -> received (the controller took the command) -> downloading (0.3.6+) -> installed (restarted with the new
    version) -> confirmed (the new version reached the web app, so it stays; 0.3.6+) - or failed / rolled_back."""
    from .devices import as_aware
    from ..models import Command
    now = utcnow()
    builds = db.scalars(select(FirmwareBuild).where(
        FirmwareBuild.device_id == controller_id,
        (FirmwareBuild.status == "ota_sent") | FirmwareBuild.ota_step.in_(("installed",)))).all()
    for b in builds:
        m = re.search(r"command (\d+)", b.message or "")
        cmd = db.get(Command, int(m.group(1))) if m else None
        step = b.ota_step or "sent"   # updates started before step tracking

        if step == "installed":
            # Waiting for the new version to confirm itself, or for the old one to come back (rollback).
            # Same version re-installed: only the app slot tells them apart.
            back = ((b.ota_from and fw == b.ota_from and fw != b.fw_version)
                    or (ota is not None and ota.slot and b.ota_slot and ota.slot != b.ota_slot))
            if back:
                from .device_api import hold_replies
                hold_replies(controller_id, 0)
                b.ota_step, b.status = "rolled_back", "upload_failed"
                slot = f" (app slot {ota.slot})" if ota is not None and ota.slot else ""
                b.message = ((f"Rollback test passed: v{b.fw_version} could not reach the web app, so the controller "
                              f"went back to v{fw}{slot} by itself.") if b.ota_test else
                             (f"Over Wi-Fi: v{b.fw_version} was installed but never reached the web app, so the "
                              f"controller went back to v{fw}{slot} by itself."))
            elif fw == b.fw_version and ota is not None and ota.confirmed:
                b.ota_step = "confirmed"
                b.message = f"Updated over Wi-Fi to v{fw}: confirmed (it reached the web app, so it stays)."
                if b.ota_test:
                    b.message = (f"Rollback test FAILED: v{fw} confirmed itself although the web app wasn't answering "
                                 f"(or the test ran out of time), so it stays. Check its event log.")
            elif fw == b.fw_version and (ota is None or not ota.trial):
                b.ota_step = "confirmed"   # not on trial (or doesn't report it): nothing more to wait for
            continue

        if cmd is not None and cmd.status == "failed":
            b.status, b.ota_step = "upload_failed", "failed"
            b.message = f"Over Wi-Fi: {cmd.result or 'the controller refused the update'}"
            continue
        sent = as_aware(cmd.sent_at) if cmd is not None else None
        restarted = sent is not None and uptime_s < (now - sent).total_seconds()
        if fw == b.fw_version and restarted:
            b.status = "uploaded"
            b.ota_step = "confirmed" if ota is not None and ota.confirmed else "installed"
            b.ota_slot = ota.slot if ota is not None else None
            b.message = f"Updated over Wi-Fi: the controller restarted and reports v{fw}."
            if b.ota_test and b.ota_step == "installed":
                from .device_api import hold_replies
                hold_replies(controller_id, ROLLBACK_TEST_S)
                b.message = ("Rollback test: v{0} is on trial and the web app is not answering it, so in about "
                             "10 minutes it should go back to v{1} by itself.").format(fw, b.ota_from)
            if cmd is not None and cmd.status in ("pending", "sent"):
                cmd.status, cmd.result, cmd.done_at = "done", f"OK update installed, now v{fw}", now
            dev = db.scalars(select(Device).where(Device.device_id == controller_id)).first()
            if dev is not None:
                dev.programmed_at = now
            continue
        if ota is not None and ota.phase == "downloading":
            b.ota_step = "downloading"
        elif step == "sent" and cmd is not None and last_cmd is not None and cmd.id <= last_cmd:
            b.ota_step = "received"
        if cmd is not None and (now - as_aware(cmd.created_at)).total_seconds() > OTA_GIVE_UP_S:
            b.status, b.ota_step = "upload_failed", "failed"
            b.message = "Over Wi-Fi: the controller didn't install the update within 15 minutes."
            if cmd.status in ("pending", "sent"):
                cmd.status, cmd.result, cmd.done_at = "failed", "update not installed within 15 minutes", now


def ota_view(b: FirmwareBuild | None) -> dict | None:
    """The latest update over Wi-Fi of one controller, for the Devices page's step tracker."""
    if b is None:
        return None
    step = b.ota_step or {"ota_sent": "sent", "uploaded": "confirmed", "upload_failed": "failed"}.get(b.status, "")
    return {"status": b.status, "step": step, "version": b.fw_version, "from": b.ota_from,
            "message": (b.message or "").split(" Download link")[0], "at": b.updated_at}


@router.get("/devices")
def programmed_devices(_user: User = Depends(developer_only), db: Session = Depends(get_db)):
    """Every device in the system: boards flashed by the Developer login (newest first), then boards a
    technician registered straight from their label during an installation. Shows who each one belongs to."""
    from .devices import as_aware, to_out
    devs = db.scalars(select(Device)).all()
    devs.sort(key=lambda d: (d.programmed_at is None,
                             -(as_aware(d.programmed_at) or as_aware(d.created_at)).timestamp()))
    people = {u.id: u for u in db.scalars(select(User).where(
        User.id.in_({d.owner_id for d in devs if d.owner_id} | {d.technician_id for d in devs if d.technician_id})))}
    name = lambda uid: (people[uid].name or people[uid].email) if uid in people else None  # noqa: E731
    # the latest update over Wi-Fi per controller
    last_ota: dict[str, FirmwareBuild] = {}
    for b in db.scalars(select(FirmwareBuild).where(FirmwareBuild.ota_step.isnot(None) | FirmwareBuild.message.ilike("%over Wi-Fi%"))
                        .order_by(FirmwareBuild.id)):
        last_ota[b.device_id] = b
    rows = []
    for d in devs:
        o = last_ota.get(d.device_id)
        rows.append({
            "device_id": d.device_id, "kind": d.kind, "fw_version": d.fw_version,
            "programmed_at": d.programmed_at,
            "programmed_here": d.programmed_at is not None,
            "status": "Assigned" if d.owner_id else "Programmed - not assigned",
            "owner_id": d.owner_id,
            "owner": name(d.owner_id),
            "owner_email": people[d.owner_id].email if d.owner_id in people else None,
            "technician": name(d.technician_id),
            "online": to_out(d).online if d.kind == "motor" else False,
            "motor_on": bool((d.status or {}).get("motor", {}).get("on")) if d.kind == "motor" else False,
            "linked": bool(d.key_hash),
            "ota_ready": d.kind == "motor" and fw_tuple(d.fw_version) >= fw_tuple(OTA_MIN_FW),
            "ota": ota_view(o),
        })
    return rows
