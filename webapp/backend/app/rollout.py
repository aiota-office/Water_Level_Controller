"""Step-by-step firmware updates over Wi-Fi ("staged rollout"), the way large device fleets are updated:

1. First group: a small share of the controllers (10 % by default, at least one) get the new version.
2. Watching: the first group runs the new version for a while (30 min by default). If any of them failed to install,
   went back to the old version by itself, went offline or raised a motor fault, the update STOPS there: nobody else
   gets it, and the ones that took it are put back on their old version (when that version is in the firmware library).
3. Everyone else: the rest are updated, one after the other.

A controller that can't take the update right now (offline, motor running) waits and is tried again every minute for
up to a day. Each controller's own safety net still works too: a new version that can't reach the web app goes back to
the old one by itself within 10 minutes.

`tick()` moves every running update along; a background thread calls it every minute."""
from __future__ import annotations

import logging
import math
import threading
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from .db import SessionLocal
from .models import Alert, Device, FirmwareBuild, FirmwareTemplate, Rollout, User, utcnow

log = logging.getLogger("wlc.rollout")

ACTIVE = ("first", "watching", "rest")
WAIT_MAX = timedelta(hours=24)       # a controller that can't be updated for this long is skipped
OFFLINE_PROBLEM = timedelta(minutes=10)
TICK_S = 60
_stop = threading.Event()
_thread: threading.Thread | None = None


def _aware(dt):
    from .routers.devices import as_aware
    return as_aware(dt)


def _now_iso() -> str:
    return utcnow().isoformat()


def _save(r: Rollout, devices: dict) -> None:
    """Store the per-controller states. The dicts are changed in place (and builds commit on the way), so the column is
    marked as changed explicitly; a plain assignment of an equal value would not be written."""
    r.devices = devices
    flag_modified(r, "devices")


def eligible(db: Session, version: str, device_ids: list[str] | None = None) -> tuple[list[Device], list[dict]]:
    """(controllers that should get `version`, the ones left out and why)."""
    from .routers.firmware import OTA_MIN_FW, fw_tuple
    q = select(Device).where(Device.kind == "motor", Device.owner_id.isnot(None)).order_by(Device.device_id)
    if device_ids:
        q = q.where(Device.device_id.in_([d.strip().upper() for d in device_ids]))
    ok, left = [], []
    for d in db.scalars(q):
        if d.fw_version == version:
            left.append({"device_id": d.device_id, "why": f"already runs {version}"})
        elif not d.key_hash:
            left.append({"device_id": d.device_id, "why": "not linked to this web app (no server key)"})
        elif fw_tuple(d.fw_version) < fw_tuple(OTA_MIN_FW):
            left.append({"device_id": d.device_id, "why": f"runs {d.fw_version or '?'}: needs one USB update first"})
        else:
            ok.append(d)
    return ok, left


def create(db: Session, user: User, base_url: str, template_id: int | None, first_pct: int, soak_min: int,
           device_ids: list[str] | None = None) -> Rollout:
    from fastapi import HTTPException
    from .routers.devices import to_out
    from .routers.firmware import get_template
    if db.scalars(select(Rollout).where(Rollout.state.in_(ACTIVE))).first():
        raise HTTPException(409, "A step-by-step update is already running. Stop it or let it finish first.")
    t = get_template(db, "motor", template_id)
    targets, _ = eligible(db, t.version, device_ids)
    if not targets:
        raise HTTPException(400, f"No controller needs version {t.version} (or none can take an update over Wi-Fi).")
    first_n = max(1, math.ceil(len(targets) * first_pct / 100))
    # The first group: controllers online now first, so the test starts at once
    ordered = sorted(targets, key=lambda d: (not to_out(d).online, d.device_id))
    first = {d.device_id for d in ordered[:first_n]}
    devices = {d.device_id: {"wave": 1 if d.device_id in first else 2, "state": "waiting", "build_id": None,
                             "from": d.fw_version, "msg": "", "since": _now_iso()} for d in targets}
    r = Rollout(kind="motor", template_id=t.id, version=t.version, first_pct=first_pct, soak_min=soak_min, state="first",
                devices=devices, base_url=base_url, created_by_id=user.id)
    db.add(r)
    db.commit()
    tick(db)
    return r


def _start_updates(jobs: list[tuple[int, str]], user_id: int, base_url: str) -> None:
    from .routers.firmware import _ota_bulk_worker
    if jobs:
        threading.Thread(target=_ota_bulk_worker, args=(jobs, user_id, base_url), daemon=True, name="rollout-ota").start()


def _send(db: Session, r: Rollout, device_id: str, info: dict, user: User, template_id: int, jobs: list) -> None:
    """Queue one controller's update when it can take it now; otherwise leave it waiting (or skip it after a day)."""
    from .routers.firmware import _get_build, _new_build, ota_blocker
    dev = db.scalars(select(Device).where(Device.device_id == device_id)).first()
    block = ota_blocker(db, dev, device_id, r.base_url)
    if block:
        info["msg"] = block[1]
        if utcnow() - datetime.fromisoformat(info["since"]) > WAIT_MAX:
            info["state"], info["msg"] = "skipped", f"Skipped after waiting a day: {block[1]}"
        return
    built = _new_build(db, user, "motor", device_id, template_id)
    b = _get_build(db, built["build"]["id"])
    b.ota_step, b.ota_from = "building", dev.fw_version
    b.message = f"Waiting to be built (step-by-step update #{r.id})"
    info.update(state="sending", build_id=b.id, msg="Building and sending", since=_now_iso())
    jobs.append((b.id, device_id))


def _follow(db: Session, info: dict) -> None:
    """Move one controller's state along from its build's update steps."""
    b = db.get(FirmwareBuild, info["build_id"]) if info.get("build_id") else None
    if b is None:
        info["state"], info["msg"] = "failed", "The update record went missing"
        return
    if b.ota_step == "confirmed":
        info["state"], info["msg"], info["at"] = "ok", f"Runs {b.fw_version}", _now_iso()
    elif b.ota_step in ("failed", "rolled_back") or b.status in ("compile_failed", "upload_failed"):
        info["state"] = "failed"
        info["msg"] = (b.message or "The update failed").split(" Download link")[0][:240]


def _problem_after_update(db: Session, device_id: str, since_iso: str | None) -> str:
    """Why a controller that took the new version looks unwell now ("" = it looks fine)."""
    from .routers.devices import to_out
    dev = db.scalars(select(Device).where(Device.device_id == device_id)).first()
    if dev is None:
        return "it was removed"
    since = datetime.fromisoformat(since_iso) if since_iso else utcnow() - timedelta(hours=1)
    seen = _aware(dev.last_seen)
    if not to_out(dev).online and (seen is None or utcnow() - seen > OFFLINE_PROBLEM):
        return "it went offline after the update"
    bad = db.scalars(select(Alert).where(Alert.controller_id == device_id, Alert.kind.in_(("motor_fault", "no_rise")),
                                         Alert.started_at >= since)).first()
    if bad is not None:
        return f"it raised \"{bad.text[:80]}\" after the update"
    return ""


def _put_back(db: Session, r: Rollout, user: User, jobs: list) -> int:
    """Send the old version back to the first-group controllers that took the new one."""
    from .routers.firmware import _get_build, _new_build, ota_blocker
    n = 0
    for device_id, info in r.devices.items():
        if info["wave"] != 1 or info["state"] != "ok":
            continue
        old = db.scalars(select(FirmwareTemplate).where(FirmwareTemplate.kind == "motor", FirmwareTemplate.version == info.get("from"))
                         .order_by(FirmwareTemplate.id.desc())).first()
        if old is None:
            info["msg"] = f"Its old version {info.get('from') or '?'} is not in the firmware library: put it back by USB, or upload that version"
            continue
        dev = db.scalars(select(Device).where(Device.device_id == device_id)).first()
        block = ota_blocker(db, dev, device_id, r.base_url)
        if block:
            info["msg"] = f"Could not send the old version back yet: {block[1]}"
            continue
        built = _new_build(db, user, "motor", device_id, old.id)
        b = _get_build(db, built["build"]["id"])
        b.ota_step, b.ota_from, b.message = "building", dev.fw_version, f"Putting {old.version} back (step-by-step update #{r.id} stopped)"
        info.update(state="put_back", build_id=b.id, msg=f"Putting {old.version} back")
        jobs.append((b.id, device_id))
        n += 1
    return n


def stop(db: Session, r: Rollout, reason: str, put_back: bool = False) -> None:
    jobs: list = []
    devices = {k: dict(v) for k, v in r.devices.items()}
    _save(r, devices)
    for info in devices.values():
        if info["state"] == "waiting":
            info["state"], info["msg"] = "skipped", "Not sent: the update was stopped"
    user = db.get(User, r.created_by_id)
    if put_back and user is not None:
        _put_back(db, r, user, jobs)
        _save(r, devices)
    r.state, r.reason, r.finished_at = "stopped", reason[:300], utcnow()
    db.commit()
    if user is not None:
        _start_updates(jobs, user.id, r.base_url)
    log.info("Rollout %s stopped: %s", r.id, reason)


def tick(db: Session) -> int:
    """Move every running update along. Returns how many updates were started."""
    started = 0
    for r in db.scalars(select(Rollout).where(Rollout.state.in_(ACTIVE)).order_by(Rollout.id)).all():
        user = db.get(User, r.created_by_id)
        if user is None:
            r.state, r.reason = "stopped", "The account that started it no longer exists"
            continue
        devices = {k: dict(v) for k, v in r.devices.items()}
        jobs: list = []
        wave = 2 if r.state == "rest" else 1
        for device_id, info in devices.items():
            if info["state"] in ("sending", "put_back") and info.get("build_id"):
                if info["state"] == "put_back":
                    b = db.get(FirmwareBuild, info["build_id"])
                    if b is not None and b.ota_step in ("confirmed", "failed", "rolled_back"):
                        info["msg"] = "Old version back on it" if b.ota_step == "confirmed" else "Putting the old version back failed: check it"
                else:
                    _follow(db, info)
            elif info["state"] == "waiting" and info["wave"] == wave and r.state != "watching":
                _send(db, r, device_id, info, user, r.template_id, jobs)
        _save(r, devices)
        first = [i for i in devices.values() if i["wave"] == 1]
        if r.state == "first" and all(i["state"] in ("ok", "failed", "skipped") for i in first):
            failed = [k for k, i in devices.items() if i["wave"] == 1 and i["state"] == "failed"]
            if failed:
                _save(r, devices)
                db.commit()
                stop(db, r, f"{len(failed)} of the first {len(first)} controller(s) did not take {r.version} "
                            f"({', '.join(failed[:5])}). Nobody else was updated.", put_back=True)
                continue
            if all(i["state"] == "skipped" for i in first):
                _save(r, devices)
                db.commit()
                stop(db, r, "None of the first group could be updated (offline or busy for a day).")
                continue
            r.state, r.watch_until = "watching", utcnow() + timedelta(minutes=r.soak_min)
        if r.state == "watching":
            for k, i in devices.items():
                if i["wave"] == 1 and i["state"] == "ok":
                    why = _problem_after_update(db, k, i.get("at"))
                    if why:
                        i["state"], i["msg"] = "failed", why
            _save(r, devices)
            bad = [k for k, i in devices.items() if i["wave"] == 1 and i["state"] == "failed"]
            if bad:
                _save(r, devices)
                db.commit()
                stop(db, r, f"A controller in the first group had a problem with {r.version}: "
                            f"{bad[0]} {devices[bad[0]]['msg']}. Nobody else was updated.", put_back=True)
                continue
            if utcnow() >= _aware(r.watch_until):
                r.state = "rest"
                for device_id, info in devices.items():
                    if info["wave"] == 2 and info["state"] == "waiting":
                        info["since"] = _now_iso()
                        _send(db, r, device_id, info, user, r.template_id, jobs)
                _save(r, devices)
        _save(r, devices)
        if r.state == "rest" and all(i["state"] in ("ok", "failed", "skipped") for i in devices.values()):
            n_ok = sum(1 for i in devices.values() if i["state"] == "ok")
            r.state, r.finished_at = "done", utcnow()
            r.reason = f"{n_ok} of {len(devices)} controllers run {r.version}."
        db.commit()
        _start_updates(jobs, user.id, r.base_url)
        started += len(jobs)
    db.commit()
    return started


def view(r: Rollout) -> dict:
    counts: dict[str, int] = {}
    for i in r.devices.values():
        counts[i["state"]] = counts.get(i["state"], 0) + 1
    return {"id": r.id, "version": r.version, "template_id": r.template_id, "state": r.state, "first_pct": r.first_pct,
            "soak_min": r.soak_min, "watch_until": r.watch_until, "reason": r.reason, "created_at": r.created_at,
            "finished_at": r.finished_at, "counts": counts, "total": len(r.devices),
            "devices": [{"device_id": k, **{x: i.get(x) for x in ("wave", "state", "from", "msg")}}
                        for k, i in sorted(r.devices.items(), key=lambda kv: (kv[1]["wave"], kv[0]))]}


def _loop() -> None:
    if _stop.wait(90):
        return
    while True:
        try:
            with SessionLocal() as db:
                tick(db)
        except Exception:  # noqa: BLE001
            log.exception("Step-by-step update: tick failed")
        if _stop.wait(TICK_S):
            return


def start() -> None:
    global _thread
    _stop.clear()
    if _thread is None or not _thread.is_alive():
        _thread = threading.Thread(target=_loop, name="rollout", daemon=True)
        _thread.start()


def stop_loop() -> None:
    _stop.set()
