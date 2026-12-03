"""Request / response shapes."""
import re
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _check_email(v: str) -> str:
    v = v.strip().lower()
    if not _EMAIL_RE.match(v):
        raise ValueError("not a valid email")
    return v


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6, max_length=128)


class ForgotIn(BaseModel):
    email: str = Field(max_length=200)


class ResetIn(BaseModel):
    email: str = Field(max_length=200)
    code: str = Field(pattern=r"^\d{6}$")
    new_password: str = Field(min_length=6, max_length=128)


class LoginIn(BaseModel):
    email: str
    password: str
    # The login page used (developer / technician / supporter / owner). Each role has its own login.
    role: str | None = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: str
    name: str
    phone: str
    address: str
    role: str
    created_by_id: int | None
    is_active: bool
    photo: str | None = None
    created_at: datetime
    parent_id: int | None = None       # family member of this owner
    can_control: bool | None = None    # family member: False = view only
    summary: str | None = None         # owner's summary email: None / daily / weekly
    two_step: bool = False             # asks for an authenticator app's code after the password


class LoginOut(BaseModel):
    token: str                  # access token: send as "Authorization: Bearer <token>"
    refresh_token: str          # keep it; POST /auth/refresh with it gives a new access token
    expires_in: int             # seconds the access token works
    user: UserOut


class RefreshIn(BaseModel):
    refresh_token: str = Field(max_length=200)


class TokenOut(BaseModel):
    token: str
    expires_in: int


class LogoutIn(BaseModel):
    refresh_token: str | None = Field(default=None, max_length=200)


class EmailCodeIn(BaseModel):
    email: str

    _email = field_validator("email")(_check_email)


class EmailVerifyIn(BaseModel):
    email: str
    code: str = Field(pattern=r"^\d{6}$")

    _email = field_validator("email")(_check_email)


class UserCreate(BaseModel):
    email: str
    password: str = Field(min_length=6)
    name: str = ""
    phone: str = ""
    address: str = ""
    role: str = "owner"

    _email = field_validator("email")(_check_email)


class UserUpdate(BaseModel):
    name: str | None = None
    phone: str | None = None
    address: str | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, min_length=6)


class DeviceCreate(BaseModel):
    device_id: str = Field(pattern=r"^(SN|MC)-[A-Za-z0-9]{2,12}$")
    tank_type: str | None = Field(default=None, pattern=r"^[GOX]$")
    motor_ctrl_id: str | None = None
    owner_id: int | None = None
    network_id: int = Field(default=1, ge=1, le=65535)
    location: str = ""


class DeviceUpdate(BaseModel):
    tank_type: str | None = Field(default=None, pattern=r"^[GOX]$")
    motor_ctrl_id: str | None = None
    owner_id: int | None = None
    network_id: int | None = Field(default=None, ge=1, le=65535)
    location: str | None = None
    settings: dict | None = None
    mark_installed: bool | None = None


class DeviceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    device_id: str
    kind: str
    tank_type: str | None
    motor_ctrl_id: str | None
    network_id: int
    owner_id: int | None
    technician_id: int | None
    settings: dict
    status: dict
    fw_version: str
    location: str
    last_seen: datetime | None
    installed_at: datetime | None
    programmed_at: datetime | None = None
    online: bool = False
    key_rejected: bool = False   # motor controller: it is trying to report, but with a key this web app doesn't accept


class DeviceCreated(DeviceOut):
    device_key: str | None = None  # shown once, for motor controllers


class CommandIn(BaseModel):
    text: str = Field(min_length=3, max_length=120)


class CommandOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    controller_id: str
    text: str
    status: str
    result: str
    created_at: datetime
    done_at: datetime | None

    @field_validator("text")
    @classmethod
    def _hide_secrets(cls, v: str) -> str:
        from .security import mask_command
        return mask_command(v)


class WifiIn(BaseModel):
    """A Wi-Fi network for the controller to use (alongside the one it has now)."""
    ssid: str = Field(min_length=1, max_length=32)
    password: str = Field(default="", max_length=63)

    @field_validator("ssid")
    @classmethod
    def _ssid(cls, v: str) -> str:
        if v != v.strip() or any(ord(c) < 32 for c in v):
            raise ValueError("The Wi-Fi name can't start or end with a space or contain special characters")
        return v

    @field_validator("password")
    @classmethod
    def _password(cls, v: str) -> str:
        if v and (v != v.strip() or any(ord(c) < 32 for c in v)):
            raise ValueError("The Wi-Fi password can't start or end with a space or contain special characters")
        if v and len(v) < 8:
            raise ValueError("A Wi-Fi password is at least 8 characters (leave it empty only for a network with no password)")
        return v


class ScheduleIn(BaseModel):
    on_time: str
    off_time: str

    @field_validator("on_time", "off_time")
    @classmethod
    def _hhmm(cls, v: str) -> str:
        if not _HHMM_RE.match(v):
            raise ValueError("use HH:MM, 24-hour, e.g. 06:00")
        return v


class ScheduleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    controller_id: str
    on_time: str
    off_time: str


class ReadingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    sensor_id: str
    tank_type: str
    level: float
    distance_mm: int
    flags: int
    rssi: int
    ts: datetime


class MotorEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    motor_on: bool
    mode: str
    reason: str
    ts: datetime


class IssueCreate(BaseModel):
    title: str = Field(min_length=3, max_length=150)
    description: str = ""
    controller_id: str | None = None
    owner_id: int | None = None  # technician raising a request to a supporter for one of his owners


class IssueUpdate(BaseModel):
    status: str = Field(pattern=r"^(open|in_progress|escalated|resolved)$")


class NoteIn(BaseModel):
    text: str = Field(min_length=1)


class NoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    author_id: int
    author_role: str
    text: str
    created_at: datetime


class IssueOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    owner_id: int
    controller_id: str | None
    title: str
    description: str
    status: str
    technician_id: int | None
    supporter_id: int | None
    raised_by_role: str | None = "owner"
    created_at: datetime
    updated_at: datetime
    escalated_at: datetime | None = None
    resolved_at: datetime | None = None
    notes: list[NoteOut] = []


# ---- Device (motor controller) report over Wi-Fi ----

class SensorReport(BaseModel):
    id: str
    type: str = Field(pattern=r"^[GOX]$")
    seq: int = 0
    level: float
    distance_mm: int = 0
    flags: int = 0
    rssi: int = 0
    age_s: int = 0
    online: bool | None = None  # the controller's own verdict (firmware 0.2.2+)
    snr: float | None = None         # signal-to-noise of its last LoRa packet, dB (controller 0.3.6+)
    battery_mv: int | None = None    # sensor battery (sensor 0.2.0+ with SET BATPIN)
    down_rssi: int | None = None     # how well the sensor hears the controller's ACKs (sensor 0.2.0+)


class MotorReport(BaseModel):
    on: bool
    mode: str = ""
    reason: str = ""
    fault: str = ""
    # timers for the owner's dashboard (firmware 0.2.4+)
    run_s: int = 0           # how long the motor has been ON
    manual_left_s: int = 0   # manual ON stops by itself after this
    pause_left_s: int = 0    # manual OFF: auto mode resumes after this
    start_wait_s: int = 0    # a start was asked; waiting out the minimum OFF time
    last_event: str = ""


class CommandAck(BaseModel):
    id: int
    ok: bool
    result: str = ""


class OtaReport(BaseModel):
    phase: str = ""          # "downloading" while an update over Wi-Fi downloads
    trial: bool = False      # running a just-installed version that isn't confirmed yet
    confirmed: bool = False  # that version reached the web app, so it stays
    slot: str = ""


class EventReport(BaseModel):
    n: int                   # the controller's own event number (counts up, kept through power cuts)
    text: str = Field(default="", max_length=200)
    t: int | None = None     # Unix time, when the controller knew the time
    ago_s: int | None = None  # else: how long ago (same boot)


class MeterReport(BaseModel):
    """Energy meter on the motor controller (PZEM-004T, firmware 0.3.14+)."""
    ok: bool = False
    v: float | None = None       # mains volts
    a: float | None = None       # motor amps
    w: float | None = None       # watts
    kwh: float | None = None     # the meter's running total
    hz: float | None = None
    pf: float | None = None
    volt_bad: bool = False       # outside SET VMIN / VMAX: the controller keeps the motor off


class FlowReport(BaseModel):
    lpm: float | None = None     # litres per minute now
    litres: float | None = None  # running total since the controller started


class DeviceReport(BaseModel):
    fw: str = ""
    uptime: int = 0
    wifi_rssi: int = 0
    wifi_ssid: str | None = Field(default=None, max_length=40)    # the network it is on (firmware 0.3.8+), never the password
    wifi_spare: str | None = Field(default=None, max_length=40)   # the second network it has saved
    motor: MotorReport
    thresholds: dict = {}
    sensors: list[SensorReport] = []
    acks: list[CommandAck] = []
    last_cmd: int | None = None  # newest command ID the controller has taken (firmware 0.3.3+)
    ota: OtaReport | None = None              # firmware 0.3.6+
    events: list[EventReport] = []            # event log entries not confirmed yet (firmware 0.3.6+)
    meter: MeterReport | None = None          # energy meter, when fitted (firmware 0.3.14+)
    flow: FlowReport | None = None            # flow meter, when fitted (firmware 0.3.14+)


# ---- Developer firmware builder ----

class FirmwareGenerateIn(BaseModel):
    kind: str = Field(pattern=r"^(sensor|motor)$")
    device_id: str = Field(pattern=r"^(SN|MC)-[A-Za-z0-9]{2,12}$")
    template_id: int | None = None  # firmware library version; default = the active one


class FirmwareTemplateIn(BaseModel):
    kind: str = Field(pattern=r"^(sensor|motor)$")
    code: str = Field(min_length=50, max_length=500_000)
    filename: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=4000)
    activate: bool = False


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=30)
    photo: str | None = None  # data:image/...;base64,...  ("" removes it)

    @field_validator("photo")
    @classmethod
    def _photo(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return v
        if not re.match(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$", v):
            raise ValueError("photo must be a PNG, JPEG or WebP image")
        if len(v) > 600_000:
            raise ValueError("photo is too large (max about 400 KB)")
        return v


class FirmwareCodeIn(BaseModel):
    code: str = Field(min_length=20, max_length=500_000)


class UsbPortIn(BaseModel):
    port: str = Field(pattern=r"^(COM\d{1,3}|/dev/[A-Za-z0-9._-]+)$")


class UsbCommandsIn(UsbPortIn):
    commands: list[str] = Field(min_length=1, max_length=40)


class UsbReadIdIn(UsbPortIn):
    kind: str = Field(pattern=r"^(sensor|motor)$")


class OtaBulkIn(BaseModel):
    device_ids: list[str] = Field(min_length=1, max_length=50)


class DeviceEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    n: int
    text: str
    ts: datetime
    time_known: bool
    received_at: datetime


class FirmwareResultIn(BaseModel):
    ok: bool
    message: str = ""


class FirmwareBuildOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    device_id: str
    kind: str
    fw_version: str
    status: str
    message: str
    has_bin: bool = False
    edited: bool = False
    template_id: int | None = None
    created_at: datetime
    updated_at: datetime
