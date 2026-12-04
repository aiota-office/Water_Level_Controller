"""AI helper: answers a question about one site in plain words ("Why didn't the motor start yesterday?") from that site's
own records. It tries Claude (Anthropic's API), then a free local model through Ollama, then the built-in rules.

Off until ANTHROPIC_API_KEY is set in the server's .env (ASSISTANT_ENABLED=0 turns it off again). When it is on, the
question and a summary of the site's data are sent to Anthropic to write the answer: no names, emails or phone numbers.
Each login may ask ASSISTANT_DAILY_LIMIT questions a day."""
from __future__ import annotations

import logging
import time
from datetime import datetime, timedelta

import anthropic
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import alerts, builtin_helper, config, insights, smart
from .models import Alert, Device, DeviceEvent, MotorEvent, Schedule, utcnow
from .ratelimit import FailureLimiter

log = logging.getLogger("wlc.assistant")

MODEL = config.ASSISTANT_MODEL
LANG = {"en": "English", "hi": "Hindi", "mr": "Marathi", "kn": "Kannada"}
daily = FailureLimiter(config.ASSISTANT_DAILY_LIMIT, 24 * 3600)     # questions per login per day
_client: anthropic.Anthropic | None = None
_claude_skip_until = 0.0

SYSTEM = """You are the JALOTA helper, inside the web app of a smart water level controller used in Indian homes, apartments and farms.
You mainly answer questions about ONE site, using the site data in the user's message (for general questions you may use your own knowledge). Times are India time (IST).

How a JALOTA site works:
- Tank sensors (ultrasonic, LoRa radio) measure the overhead tank and the ground tank (sump) and send the level in %.
- The motor controller (ESP32) switches the pump by itself: ON when the overhead tank is below the LOW level and the ground
  tank is above its minimum (GMIN); OFF when the overhead tank reaches the HIGH level, when the ground tank falls to its
  minimum (protects the pump from running dry), when a sensor reports an error or goes silent (6 minutes while running,
  11 minutes otherwise), on overflow, or when the longest run time (MAXRUN) is reached, which is a fault.
- Dry-run stop: if the overhead tank does not rise by 2% within a few minutes of running (NORISE), the motor stops with a
  fault: no water at the source, a pump that lost its prime, or a blocked pipe.
- Between two starts the pump rests MINOFF minutes. After a fault it retries after 30 minutes.
- The owner can press Turn ON (runs at most 20 minutes), Turn OFF (pauses automatic control for 60 minutes), Auto (back to
  automatic), "Fill to full", and set up to 4 ON/OFF schedules. Away mode takes the schedules off while they are away.
- The controller keeps working without Wi-Fi; the app just stops getting updates. "Offline" means the controller has not
  reported (power cut, router off, weak Wi-Fi).
- Water, electricity, forecasts and pump health are estimates worked out from the tank level and the motor's run time.

How to answer:
- Be short and practical: two to six sentences, or a few short points. Plain words, no jargon, no tables.
- Base every statement on the data given. Quote the times and numbers that show it. If the data does not show the
  answer, say so plainly and say what to check. Never invent readings or events.
- For anything electrical, opening the controller, or the pump itself, tell them to call their technician.
- If the question is not about this water system, answer it helpfully and briefly anyway, as a general assistant would, and keep to the same short plain style."""


def enabled() -> bool:
    return config.ASSISTANT_ENABLED     # the built-in rules need no key


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY, timeout=90.0, max_retries=2)
    return _client


def _t(dt) -> str:
    """A time as "03 Dec 09:28" India time (accepts a datetime or an ISO string)."""
    if not dt:
        return "never"
    if isinstance(dt, str):
        dt = datetime.fromisoformat(dt)
    return insights.ist(insights.aware(dt)).strftime("%d %b %H:%M")


def site_context(db: Session, dev: Device, staff: bool) -> str:
    """Everything the helper may use about one controller, as plain text (no personal details)."""
    now = utcnow()
    st = dev.status or {}
    motor = st.get("motor") or {}
    th = st.get("thresholds") or {}
    s = insights.site_settings(dev)
    seen = insights.aware(dev.last_seen)
    online = bool(seen and (now - seen).total_seconds() < config.OFFLINE_AFTER_SECONDS)
    lines = [f"Now: {_t(now)} IST",
             f"Controller {dev.device_id}, firmware {dev.fw_version or '?'}, {'ONLINE' if online else 'OFFLINE'} (last report {_t(dev.last_seen)}).",
             f"Wi-Fi signal: {st['wifi_rssi']} dBm." if online and st.get("wifi_rssi") else "",
             f"Motor now: {'ON' if motor.get('on') else 'OFF'}; mode {motor.get('mode') or '?'}"
             + (f"; fault: {motor['fault']}" if motor.get("fault") else "")
             + (f"; reason: {motor['reason']}" if motor.get("reason") else "")
             + (f"; last event: {motor['last_event']}" if motor.get("last_event") else "") + ".",
             "Settings: " + ", ".join(f"{k.upper()} {v}" for k, v in th.items() if v is not None) + "." if th else "Settings: not reported yet."]
    if s["motor_hp"]:
        lines.append(f"Motor power: {s['motor_hp']} HP" + (f", electricity rate Rs {s['tariff']}/unit." if s["tariff"] else "."))
    if s["away_until"]:
        lines.append(f"Away mode until {_t(s['away_until'])}: schedules are off.")
    for x in st.get("sensors") or []:
        kind = {"O": "overhead tank", "G": "ground tank"}.get(x.get("type"), "other tank")
        bits = [f"level {x.get('level')}%" if x.get("level") is not None and float(x["level"]) >= 0 else "no level",
                f"flags {x.get('flags')}" if x.get("flags") else "", f"last packet {x.get('age_s')} s before the report" if x.get("age_s") is not None else "",
                f"signal {x.get('rssi')} dBm" if x.get("rssi") else "", f"battery {x.get('battery_mv')} mV" if x.get("battery_mv") else ""]
        lines.append(f"Sensor {x.get('id')} ({kind}): " + ", ".join(b for b in bits if b) + ".")
    scheds = db.scalars(select(Schedule).where(Schedule.controller_id == dev.device_id)).all()
    lines.append("Schedules: " + (", ".join(f"{x.on_time}-{x.off_time}" for x in scheds) if scheds else "none") + ".")

    events = db.scalars(select(MotorEvent).where(MotorEvent.controller_id == dev.device_id, MotorEvent.ts >= now - timedelta(hours=72))
                        .order_by(MotorEvent.ts.desc()).limit(40)).all()
    lines.append("\nMotor ON/OFF, last 3 days (newest first):")
    lines += [f"- {_t(e.ts)} {'ON' if e.motor_on else 'OFF'} ({e.mode}{', ' + e.reason if e.reason else ''})" for e in events] or ["- none"]

    log_rows = db.scalars(select(DeviceEvent).where(DeviceEvent.controller_id == dev.device_id, DeviceEvent.ts >= now - timedelta(days=3))
                          .order_by(DeviceEvent.ts.desc()).limit(40)).all()
    lines.append("\nController's own event log, last 3 days (newest first):")
    lines += [f"- {_t(e.ts)}{'' if e.time_known else ' (time unsure)'} {e.text}" for e in log_rows] or ["- none"]

    alert_rows = db.scalars(select(Alert).where(Alert.controller_id == dev.device_id, Alert.started_at >= now - timedelta(days=14))
                            .order_by(Alert.started_at.desc()).limit(20)).all()
    lines.append("\nAlerts, last 14 days (newest first):")
    lines += [f"- {_t(a.started_at)} {alerts.KINDS.get(a.kind, ('', a.kind, ''))[1]}: {a.text} "
              f"({'still active' if a.cleared_at is None else 'cleared ' + _t(a.cleared_at)})" for a in alert_rows] or ["- none"]

    try:
        u = insights.usage(db, dev, now)
        for name, p in u["periods"].items():
            lines.append(f"Usage {name}: motor ran {p['minutes']:.0f} min in {p['starts']} starts"
                         + (f", about {p['litres']} litres filled" if p["litres"] is not None else "")
                         + (f", about {p['units']} units of electricity" if p["units"] is not None else "") + ".")
        f = smart.forecast(db, dev, now)
        if f.get("level") is not None:
            lines.append(f"Forecast: overhead tank {f['level']}%, state {f['state']}, using about {f['rate_pct_h']}%/hour now"
                         + (f"; motor expected to start by itself around {_t(f['low_at'])}" if f.get("auto_start") and f.get("low_at") else "")
                         + (f"; runs out around {_t(f['empty_at'])} ({f['why_no_auto']})" if f.get("empty_at") else "")
                         + (f"; full around {_t(f['full_at'])}" if f.get("full_at") else "")
                         + (f"; busiest hour {f['busiest_hour']}:00." if f.get("busiest_hour") is not None else "."))
        p = smart.pump_health(db, dev, now)
        if p.get("score") is not None:
            lines.append(f"Pump health {p['score']}/100 ({p['status']}): fills {p['current']} {p['unit']} now, "
                         f"{p['baseline']} {p['unit']} when new or serviced; {p['dry_runs_30d']} runs without water in 30 days.")
        sv = insights.service_state(db, dev, now)
        lines.append(f"Service: {'DUE - ' + sv['why'] if sv['due'] else 'not due'}; motor ran {sv['hours_since']} h since the last service.")
    except Exception:  # noqa: BLE001 - the estimates are a bonus; answer without them
        log.exception("Assistant: estimates failed for %s", dev.device_id)
    if staff:
        lines.append("\n(The person asking is a staff member: technical detail is welcome.)")
    return "\n".join(x for x in lines if x)


class HelperError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def ask_claude(context: str, question: str, lang: str = "en") -> dict:
    """One question, one answer. Raises HelperError with a status for the web app."""
    language = LANG.get(lang, "English")
    content = (f"<site_data>\n{context}\n</site_data>\n\nQuestion: {question.strip()}"
               + (f"\n\nAnswer in {language}." if language != "English" else ""))
    try:
        r = client().beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=SYSTEM,
            output_config={"effort": config.ASSISTANT_EFFORT},
            # If a safety check declines the request, the API retries it on a suitable fallback model in the same call
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            messages=[{"role": "user", "content": content}],
        )
    except anthropic.AuthenticationError:
        raise HelperError(503, "The AI helper's key (ANTHROPIC_API_KEY) was not accepted. Ask the admin to check it.") from None
    except anthropic.PermissionDeniedError:
        raise HelperError(503, "The AI helper's key is not allowed to use this model. Ask the admin to check it.") from None
    except anthropic.RateLimitError:
        raise HelperError(429, "The AI helper is busy right now. Try again in a minute.") from None
    except anthropic.BadRequestError as e:
        log.warning("Assistant: bad request: %s", e.message)
        if "credit balance" in str(e.message).lower():
            raise HelperError(503, "The AI helper's Anthropic account has no credit left. Ask the admin to add credit at console.anthropic.com (Plans & Billing).") from None
        raise HelperError(502, "The AI helper could not answer that. Try asking in a different way.") from None
    except anthropic.APIStatusError as e:
        log.warning("Assistant: API error %s: %s", e.status_code, e.message)
        raise HelperError(502, "The AI service had a problem. Try again in a minute.") from None
    except anthropic.APIConnectionError:
        raise HelperError(502, "The server could not reach the AI service. Check its internet connection.") from None
    if r.stop_reason == "refusal":
        return {"answer": "I can't help with that question. Ask me about your tanks, motor, alerts or usage.", "model": r.model}
    text = "\n".join(b.text for b in r.content if b.type == "text").strip()
    if r.stop_reason == "max_tokens" and text:
        text += " …"
    return {"answer": text or "I couldn't find an answer in this site's data.", "model": r.model}


def ask_ollama(context: str, question: str, lang: str = "en") -> dict:
    """A model running on this computer through Ollama (ollama.com): free, private, no internet needed."""
    language = LANG.get(lang, "English")
    context = context[:3500]        # newest records come first; a shorter prompt is answered faster
    content = (f"<site_data>\n{context}\n</site_data>\n\nQuestion: {question.strip()}"
               + (f"\n\nAnswer in {language}." if language != "English" else ""))
    try:
        r = httpx.post(f"{config.OLLAMA_URL}/api/chat", timeout=180.0, json={
            "model": config.OLLAMA_MODEL, "stream": False, "keep_alive": "60m",
            "options": {"temperature": 0.2, "num_predict": 220, "num_ctx": 3072},
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": content}]})
    except httpx.HTTPError:
        raise HelperError(502, "The local AI (Ollama) is not running.") from None
    if r.status_code != 200:
        raise HelperError(502, f"The local AI (Ollama) answered {r.status_code}: is the model {config.OLLAMA_MODEL} installed?")
    text = ((r.json().get("message") or {}).get("content") or "").strip()
    if not text:
        raise HelperError(502, "The local AI gave an empty answer.")
    return {"answer": text, "model": f"{config.OLLAMA_MODEL} (local)"}


def ask(context: str, question: str, lang: str = "en", db: Session | None = None, dev: Device | None = None) -> dict:
    """One question, one answer. Tries Claude, then a local Ollama model, then the built-in rules (ASSISTANT_PROVIDER)."""
    chain = {"anthropic": ["anthropic"], "ollama": ["ollama"], "builtin": ["builtin"]}.get(config.ASSISTANT_PROVIDER)
    if chain is None:
        chain = (["anthropic"] if config.ANTHROPIC_API_KEY else []) + ["ollama", "builtin"]
    global _claude_skip_until
    last: HelperError | None = None
    # Common site questions: the rules answer at once with the real numbers (English only; other languages go to the AI)
    if config.ASSISTANT_FAST and config.ASSISTANT_PROVIDER == "auto" and lang == "en" and db is not None and dev is not None and builtin_helper.is_fast(question):
        return {"answer": builtin_helper.answer(db, dev, question), "model": "built-in helper"}
    for name in chain:
        try:
            if name == "anthropic" and time.time() < _claude_skip_until:
                continue
            if name == "anthropic":
                return ask_claude(context, question, lang)
            if name == "ollama":
                return ask_ollama(context, question, lang)
            if db is not None and dev is not None:
                return {"answer": builtin_helper.answer(db, dev, question), "model": "built-in helper"}
        except HelperError as e:
            log.info("Assistant: %s unavailable (%s)", name, e.message)
            last = e
            if name == "anthropic" and e.status == 503:
                _claude_skip_until = time.time() + 600      # key or credit problem: skip Claude for 10 minutes
    raise last or HelperError(503, "The AI helper has no way to answer right now.")


def warm_up() -> None:
    """Load the local model into memory at start-up, so the first question is not slow."""
    if config.ASSISTANT_PROVIDER not in ("auto", "ollama"):
        return
    try:
        httpx.post(f"{config.OLLAMA_URL}/api/generate", timeout=120.0, json={"model": config.OLLAMA_MODEL, "prompt": "hi", "stream": False, "keep_alive": "60m", "options": {"num_predict": 1, "num_ctx": 3072}})
    except httpx.HTTPError:
        pass
