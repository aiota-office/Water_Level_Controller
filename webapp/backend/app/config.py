"""Settings read from environment variables (or a .env file next to the backend folder)."""
import os
from pathlib import Path


def _load_env_file() -> None:
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


_load_env_file()

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql+psycopg://wlc:wlc@localhost:5432/wlc")
JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")
# Login: a short access token (sent with every request) and a long refresh token (only used to get a new access token).
# Logging out, or a password change, ends the session at once.
ACCESS_MINUTES = int(os.getenv("ACCESS_MINUTES", "30"))
REFRESH_DAYS = int(os.getenv("REFRESH_DAYS", "30"))
# Wrong passwords: this many wrong tries for one email from one address locks that combination for LOGIN_LOCK_MINUTES.
LOGIN_MAX_FAILURES = int(os.getenv("LOGIN_MAX_FAILURES", "5"))
LOGIN_LOCK_MINUTES = int(os.getenv("LOGIN_LOCK_MINUTES", "15"))
ADMIN_EMAIL = os.getenv("ADMIN_EMAIL", "developer@example.com")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "ChangeMe123")
# The server refuses to start with example secrets (a known signing secret lets anyone make a login token; a known
# developer password lets anyone in). Only for a trial on your own computer: ALLOW_INSECURE_DEFAULTS=1.
ALLOW_INSECURE_DEFAULTS = os.getenv("ALLOW_INSECURE_DEFAULTS", "").lower() in ("1", "true", "yes", "on")
_WEAK_SECRETS = {"dev-secret-change-me", "change-me-to-a-long-random-string", "changeme", "secret", "change-me"}
_WEAK_PASSWORDS = {"changeme123", "changeme", "password", "password123", "admin123", "12345678"}


def weak_jwt_secret() -> bool:
    return JWT_SECRET.lower() in _WEAK_SECRETS or len(JWT_SECRET) < 24


def weak_admin_password() -> bool:
    return ADMIN_PASSWORD.lower() in _WEAK_PASSWORDS or ADMIN_EMAIL.lower().endswith("@example.com")
# The first Admin login (runs the whole service: all four other logins, settings, audit log). Made on start-up when no
# admin exists yet. Leave these empty and run `python create_admin.py` instead to keep the password out of .env.
FIRST_ADMIN_EMAIL = os.getenv("FIRST_ADMIN_EMAIL", "")
FIRST_ADMIN_PASSWORD = os.getenv("FIRST_ADMIN_PASSWORD", "")
CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]

# Email for "Forgot password" codes (optional). Without SMTP_HOST the request goes to the owner's technician.
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", "") or SMTP_USER
RESET_CODE_MINUTES = 15
# A technician creating a user must first prove the email works: a 6-digit code is emailed (from SMTP_FROM) and typed in.
# Only enforced while email is set up (SMTP_HOST); EMAIL_VERIFY=0 turns it off.
EMAIL_VERIFY = os.getenv("EMAIL_VERIFY", "1") not in ("0", "false", "no", "off")
EMAIL_CODE_MINUTES = 10        # how long the code works
EMAIL_VERIFIED_MINUTES = 30    # how long a verified email can be used to create the account

# MQTT broker the motor controllers report to (optional). Without MQTT_HOST they use HTTP: POST /api/device/report.
MQTT_HOST = os.getenv("MQTT_HOST", "").strip()
MQTT_TLS = os.getenv("MQTT_TLS", "").strip().lower() in ("1", "true", "yes", "on")
MQTT_PORT = int(os.getenv("MQTT_PORT", "") or (8883 if MQTT_TLS else 1883))
MQTT_TLS = MQTT_TLS or MQTT_PORT == 8883
MQTT_USER = os.getenv("MQTT_USER", "")
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD", "")
MQTT_TOPIC_PREFIX = os.getenv("MQTT_TOPIC_PREFIX", "wlc").strip("/ ") or "wlc"
MQTT_CLIENT_ID = os.getenv("MQTT_CLIENT_ID", "wlc-webapp")
# Topics the web app listens on for controller reports (comma separated, wildcards allowed).
# A report on <base>/telemetry is answered on <base>/cmd.
MQTT_SUBSCRIBE = [t.strip() for t in os.getenv("MQTT_SUBSCRIBE", f"{MQTT_TOPIC_PREFIX}/+/telemetry").split(",") if t.strip()]

# AIOTA IoT Cloud (optional, used instead of MQTT_HOST): the controllers connect to AIOTA's broker with their
# own device logins, and the web app reads their reports and sends commands with this AIOTA account.
# The web app's address on the internet once it is hosted, e.g. https://water.example.com. Controllers then
# download updates over Wi-Fi from here (from anywhere). Empty: from this PC's address on the local network.
PUBLIC_URL = os.getenv("PUBLIC_URL", "").strip().rstrip("/")

AIOTA_API = os.getenv("AIOTA_API", "https://mqtt.aiota.tech/api").rstrip("/ ")
AIOTA_EMAIL = os.getenv("AIOTA_EMAIL", "").strip()
AIOTA_PASSWORD = os.getenv("AIOTA_PASSWORD", "")

# A sensor or controller is shown "offline" when nothing has been heard for this long.
# Matches the firmware rule: sensor lost after 3 minutes.
OFFLINE_AFTER_SECONDS = 180

# ---------- Alerts: sent automatically to the owner's email and phone ----------
OFFLINE_ALERT_MINUTES = int(os.getenv("OFFLINE_ALERT_MINUTES", "10"))   # controller silent this long: alert
ALERT_CHANNELS = [c.strip().lower() for c in os.getenv("ALERT_CHANNELS", "email,sms").split(",") if c.strip()]
# SMS: "fast2sms" (India, https://www.fast2sms.com - Quick SMS route, no DLT needed) or "twilio"
SMS_PROVIDER = os.getenv("SMS_PROVIDER", "fast2sms").strip().lower()
FAST2SMS_KEY = os.getenv("FAST2SMS_KEY", "").strip()
TWILIO_SID = os.getenv("TWILIO_SID", "").strip()
TWILIO_TOKEN = os.getenv("TWILIO_TOKEN", "").strip()
TWILIO_SMS_FROM = os.getenv("TWILIO_SMS_FROM", "").strip()            # e.g. +12025550123
TWILIO_WHATSAPP_FROM = os.getenv("TWILIO_WHATSAPP_FROM", "").strip()  # only if ALERT_CHANNELS has whatsapp
DEFAULT_COUNTRY_CODE = os.getenv("DEFAULT_COUNTRY_CODE", "+91")        # for phone numbers saved without one
APP_URL = os.getenv("APP_URL", "http://localhost:5173").rstrip("/")     # links in alert messages

# Developer firmware builder
# Folder holding sensor_node/sensor_node.ino and motor_controller/motor_controller.ino
FIRMWARE_DIR = os.getenv("FIRMWARE_DIR", str(Path(__file__).resolve().parents[3]))
ARDUINO_FQBN = os.getenv("ARDUINO_FQBN", "esp32:esp32:esp32")


def _find_arduino_cli() -> str:
    """ARDUINO_CLI from .env, else arduino-cli on PATH, else the copy bundled with Arduino IDE 2."""
    import shutil
    if os.getenv("ARDUINO_CLI"):
        return os.environ["ARDUINO_CLI"]
    if shutil.which("arduino-cli"):
        return "arduino-cli"
    bundled = Path(os.getenv("LOCALAPPDATA", "")) / "Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe"
    return str(bundled) if bundled.exists() else "arduino-cli"


def _find_esptool() -> str:
    """ESPTOOL from .env, else the esptool that comes with the ESP32 core, else esptool on PATH."""
    if os.getenv("ESPTOOL"):
        return os.environ["ESPTOOL"]
    root = Path(os.getenv("LOCALAPPDATA", "")) / "Arduino15/packages/esp32/tools/esptool_py"
    found = sorted(root.glob("*/esptool.exe")) + sorted(root.glob("*/esptool"))
    return str(found[-1]) if found else "esptool"


ARDUINO_CLI = _find_arduino_cli()
ESPTOOL = _find_esptool()

# AI helper (assistant.py): answers questions about a site with Claude. Off until an Anthropic API key is set.
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "").strip()
ASSISTANT_ENABLED = os.getenv("ASSISTANT_ENABLED", "1").lower() not in ("0", "false", "no", "off")
ASSISTANT_MODEL = os.getenv("ASSISTANT_MODEL", "claude-opus-5-5").strip()
ASSISTANT_EFFORT = os.getenv("ASSISTANT_EFFORT", "medium").strip()          # low / medium / high
# auto = Claude if a key is set, then a local Ollama model if it is running, then the built-in rules. Or pick one: anthropic / ollama / builtin
ASSISTANT_PROVIDER = os.getenv("ASSISTANT_PROVIDER", "auto").strip().lower()
ASSISTANT_FAST = os.getenv("ASSISTANT_FAST", "1").lower() not in ("0", "false", "no", "off")    # common questions answered by the rules at once
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434").strip().rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:3b").strip()
ASSISTANT_DAILY_LIMIT = int(os.getenv("ASSISTANT_DAILY_LIMIT", "40"))       # questions per login per day
