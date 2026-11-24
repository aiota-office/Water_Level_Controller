"""Link to the controllers through AIOTA IoT Cloud. Used when AIOTA_EMAIL is set in .env.

On AIOTA a device may only use its own three MQTT topics, so the web app cannot sit on the broker.
Instead it uses AIOTA's API with the account that owns the devices:

    controller --MQTT--> AIOTA --WebSocket /api/ws--> web app        status reports (telemetry)
    web app --POST /api/devices/<uid>/commands--> AIOTA --MQTT--> controller      commands

A report is the same JSON as POST /api/device/report plus "id" (controller ID) and "key" (server key).
What the web app sends back travels as an AIOTA command:
    {"command": "wlc_reply",  "params": {"commands": [...], "interval_s": 30}}   answer to a report
    {"command": "wlc_cmd",    "params": {"commands": [...]}}                     pushed straight away
    {"command": "wlc_badkey", "params": {"error": "key"}}                        wrong server key
"""
import json
import logging
import threading
import time
from urllib.parse import urlsplit

import httpx

from . import config

log = logging.getLogger("uvicorn.error")

_token = ""
_token_lock = threading.Lock()
_stop = threading.Event()
_thread: threading.Thread | None = None
_on_report = None      # mqtt_bridge.handle_report
_set_state = None      # mqtt_bridge.set_state(connected, error)


def _login() -> str:
    global _token
    with _token_lock:
        r = httpx.post(f"{config.AIOTA_API}/auth/login", timeout=15,
                       json={"email": config.AIOTA_EMAIL, "password": config.AIOTA_PASSWORD})
        if r.status_code in (401, 403):
            raise PermissionError("AIOTA refused the sign-in: check AIOTA_EMAIL and AIOTA_PASSWORD in .env")
        r.raise_for_status()
        _token = r.json()["access_token"]
        return _token


def send(topic_name: str, payload: dict) -> None:
    """Deliver what mqtt_bridge would publish on devices/<uid>/cmd as an AIOTA command."""
    uid = topic_name.split("/")[-2]
    name = "wlc_badkey" if "error" in payload else "wlc_reply" if "interval_s" in payload else "wlc_cmd"
    body = {"command": name, "params": payload}
    for attempt in (1, 2):
        token = _token or _login()
        r = httpx.post(f"{config.AIOTA_API}/devices/{uid}/commands", json=body, timeout=10,
                       headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 401 and attempt == 1:
            _login()  # the token ran out (they last 24 hours)
            continue
        if r.status_code >= 400:
            log.warning("AIOTA: command to %s not sent (%s %s)", uid, r.status_code, r.text[:120])
        return


def _handle_event(raw) -> None:
    try:
        ev = json.loads(raw)
    except ValueError:
        return
    data = ev.get("data") if isinstance(ev, dict) else None
    # other devices in the same AIOTA account are not ours: a controller report has "id" and "motor"
    if ev.get("type") != "telemetry" or not isinstance(data, dict) or "id" not in data or "motor" not in data:
        return
    _on_report(f"devices/{ev.get('device')}/telemetry", json.dumps(data).encode())


def _run() -> None:
    from websockets.sync.client import connect

    api = urlsplit(config.AIOTA_API)
    ws_url = f"{'wss' if api.scheme == 'https' else 'ws'}://{api.netloc}{api.path}/ws"
    delay = 2
    while not _stop.is_set():
        max_delay = 60
        try:
            token = _login()
            with connect(f"{ws_url}?token={token}", open_timeout=15) as ws:
                _set_state(True, "")
                log.info("AIOTA: signed in, listening for controller reports on %s", ws_url)
                delay, since = 2, time.monotonic()
                while not _stop.is_set() and time.monotonic() - since < 20 * 3600:  # new token before 24 h
                    try:
                        raw = ws.recv(timeout=5)
                    except TimeoutError:
                        continue
                    try:
                        _handle_event(raw)
                    except Exception:
                        log.exception("AIOTA: failed to handle an event")
        except Exception as e:  # sign-in refused, network down, socket closed: say why and retry
            if isinstance(e, PermissionError):  # wrong email or password: retrying can't help and may lock the account
                _set_state(False, str(e))
                log.error("AIOTA: %s. Fix them and restart the backend.", e)
                return
            _set_state(False, str(e)[:200] or type(e).__name__)
            log.warning("AIOTA: %s (retrying in %s s)", str(e)[:200] or type(e).__name__, delay)
        else:
            _set_state(False, "")
        _stop.wait(delay)
        delay = min(delay * 2, max_delay)


def start(on_report, set_state) -> None:
    global _thread, _on_report, _set_state
    _on_report, _set_state = on_report, set_state
    _stop.clear()
    _thread = threading.Thread(target=_run, name="aiota-link", daemon=True)
    _thread.start()


def stop() -> None:
    _stop.set()
    if _thread is not None:
        _thread.join(timeout=8)
