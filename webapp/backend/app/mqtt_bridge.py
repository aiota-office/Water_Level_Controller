"""MQTT link to the motor controllers (firmware 0.3.0+).

Two ways, chosen in .env:
  AIOTA_EMAIL set  -> AIOTA IoT Cloud: see aiota_link.py (the controllers are on AIOTA's broker, the web
                      app uses AIOTA's API). This file still stores the reports and decides the replies.
  MQTT_HOST set    -> a broker you run yourself: the web app connects to it directly, as described below.

Topics (<base> is "wlc/<MC-xxxxxx>" by default, or whatever the broker gives the device, e.g. "devices/dev_1234"):
    <base>/telemetry   controller -> web app   status JSON, same fields as POST /api/device/report
                                               plus "id": controller ID and "key": its server key
    <base>/cmd         web app -> controller   {"commands": [{"id": 7, "cmd": "SET LOW 30"}], "interval_s": 30}

The web app listens on MQTT_SUBSCRIBE (default "wlc/+/telemetry"). Every report gets a reply on the
matching cmd topic (that reply carries "interval_s"). A command queued in the web app is also pushed
straight away, without waiting for the next report. A wrong key gets {"error": "key"}.
"""
import json
import logging
import threading
import time

from pydantic import ValidationError
from sqlalchemy import event
from sqlalchemy.orm import Session

from urllib.parse import urlsplit

from . import aiota_link, config
from .db import SessionLocal
from .routers.device_api import process_report, take_pending
from .schemas import DeviceReport

log = logging.getLogger("uvicorn.error")

_client = None
_connected = False
_last_error = ""
_seen: dict[str, float] = {}   # controller ID -> time.monotonic() of its last good MQTT report
_cmd_topic: dict[str, str] = {}  # controller ID -> the cmd topic next to the topic it reports on
_lock = threading.Lock()       # one report or push at a time (paho thread vs. request threads)


def aiota() -> bool:
    """AIOTA IoT Cloud mode: reports come in over its WebSocket, commands go out through its API."""
    return bool(config.AIOTA_EMAIL)


def enabled() -> bool:
    return bool(config.MQTT_HOST) or aiota()


def set_state(connected: bool, error: str) -> None:
    global _connected, _last_error
    _connected, _last_error = connected, error




def on_mqtt(controller_id: str) -> bool:
    """True when this controller reported over MQTT recently, so a pushed command will reach it."""
    return time.monotonic() - _seen.get(controller_id.upper(), -1e9) < config.OFFLINE_AFTER_SECONDS


def info() -> dict:
    if aiota():
        host = urlsplit(config.AIOTA_API).hostname or ""
        return {"enabled": True, "connected": _connected, "mode": "aiota", "host": host, "port": 1883,
                "tls": False, "user": "", "prefix": "devices", "error": _last_error}
    return {"enabled": enabled(), "connected": _connected, "mode": "mqtt", "host": config.MQTT_HOST, "port": config.MQTT_PORT,
            "tls": config.MQTT_TLS, "user": config.MQTT_USER, "prefix": config.MQTT_TOPIC_PREFIX,
            "subscribe": config.MQTT_SUBSCRIBE, "error": _last_error}


def _publish(topic_name: str, payload: dict) -> None:
    if aiota():
        aiota_link.send(topic_name, payload)
    elif _client is not None:
        _client.publish(topic_name, json.dumps(payload, separators=(",", ":")), qos=1)


def handle_report(topic_name: str, payload: bytes) -> None:
    """One message from <base>/telemetry. The controller ID is "id" in the report, else the level above the leaf."""
    parts = topic_name.split("/")
    if len(parts) < 2 or parts[-1] != "telemetry":
        return
    cmd_topic = "/".join(parts[:-1] + ["cmd"])
    try:
        data = json.loads(payload)
        controller_id = str(data.pop("id", "") or parts[-2]).strip().upper()
        key = str(data.pop("key", ""))
        body = DeviceReport.model_validate(data)
    except (ValueError, ValidationError, AttributeError):
        log.warning("MQTT: unreadable report on %s", topic_name)
        return
    with _lock, SessionLocal() as db:
        reply = process_report(db, controller_id, key, body)
    if reply is None:
        _publish(cmd_topic, {"error": "key"})
        return
    _seen[controller_id] = time.monotonic()
    _cmd_topic[controller_id] = cmd_topic
    if reply.get("silent"):
        return  # rollback test: no answer, so the firmware on trial can't confirm itself
    _publish(cmd_topic, reply)


def push_pending(controller_id: str) -> None:
    """Send waiting commands to a controller now (only if it is on MQTT; otherwise they wait for its next report)."""
    controller_id = controller_id.upper()
    if not (_connected and on_mqtt(controller_id)):
        return
    with _lock, SessionLocal() as db:
        commands = take_pending(db, controller_id)
        if not commands:
            return
        db.commit()
    _publish(_cmd_topic[controller_id], {"commands": commands})


def note_queued(db: Session, controller_id: str) -> None:
    """Called when a command is added to the session: push it once that session commits."""
    if enabled():
        db.info.setdefault("mqtt_push", set()).add(controller_id.upper())


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    for controller_id in session.info.pop("mqtt_push", ()):
        try:
            push_pending(controller_id)
        except Exception:  # a broker problem must never break the web request
            log.exception("MQTT: could not push commands to %s", controller_id)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop("mqtt_push", None)


def start() -> None:
    global _client, _last_error
    if not enabled():
        return
    if aiota():
        aiota_link.start(handle_report, set_state)
        return
    try:
        import paho.mqtt.client as mqtt
    except ImportError:
        _last_error = "paho-mqtt is not installed (pip install -r requirements.txt)"
        log.error("MQTT: %s", _last_error)
        return

    def on_connect(client, _userdata, _flags, reason_code, _props):
        global _connected, _last_error
        if reason_code.is_failure:
            _connected, _last_error = False, f"broker refused the connection: {reason_code}"
            log.error("MQTT: %s", _last_error)
            return
        _connected, _last_error = True, ""
        client.subscribe([(t, 1) for t in config.MQTT_SUBSCRIBE])
        log.info("MQTT: connected to %s:%s, listening on %s", config.MQTT_HOST, config.MQTT_PORT, ", ".join(config.MQTT_SUBSCRIBE))

    def on_disconnect(_client, _userdata, _flags, reason_code, _props):
        global _connected, _last_error
        _connected = False
        if reason_code.is_failure:
            _last_error = f"connection lost: {reason_code}"
            log.warning("MQTT: %s (retrying)", _last_error)

    def on_subscribe(_client, _userdata, _mid, reason_codes, _props):
        global _last_error
        refused = [t for t, rc in zip(config.MQTT_SUBSCRIBE, reason_codes) if rc.is_failure]
        if refused:
            _last_error = "the broker does not let this login read " + ", ".join(refused)
            log.error("MQTT: %s", _last_error)
        else:
            log.info("MQTT: subscription accepted by the broker")

    def on_connect_fail(_client, _userdata):
        global _last_error
        _last_error = f"cannot reach {config.MQTT_HOST}:{config.MQTT_PORT}"

    def on_message(_client, _userdata, msg):
        try:
            handle_report(msg.topic, msg.payload)
        except Exception:
            log.exception("MQTT: failed to handle a report on %s", msg.topic)

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=config.MQTT_CLIENT_ID)
    if config.MQTT_USER:
        client.username_pw_set(config.MQTT_USER, config.MQTT_PASSWORD)
    if config.MQTT_TLS:
        client.tls_set()  # the system's trusted certificates
    client.on_connect, client.on_disconnect = on_connect, on_disconnect
    client.on_connect_fail, client.on_message = on_connect_fail, on_message
    client.on_subscribe = on_subscribe
    client.reconnect_delay_set(min_delay=5, max_delay=300)  # a refused login must not hammer the broker
    client.connect_async(config.MQTT_HOST, config.MQTT_PORT, keepalive=30)
    client.loop_start()
    _client = client


def stop() -> None:
    global _client, _connected
    if aiota():
        aiota_link.stop()
        _connected = False
    if _client is not None:
        _client.loop_stop()
        _client.disconnect()
        _client, _connected = None, False
