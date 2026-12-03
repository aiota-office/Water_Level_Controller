"""Database tables. Field names follow the firmware (device IDs, thresholds, flags)."""
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.types import TypeDecorator
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

# admin runs the whole service (all four other logins, settings, audit log); it is never offered on the home page.
ROLES = ("admin", "developer", "technician", "supporter", "owner")


class UTCDateTime(TypeDecorator):
    """A UTC time stamp that always comes back with its time zone. PostgreSQL keeps it; SQLite (demo mode)
    drops it, which made the browser read UTC times as local times (5 h 30 min off in India)."""
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(200), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(300))
    name: Mapped[str] = mapped_column(String(120), default="")
    phone: Mapped[str] = mapped_column(String(30), default="")
    address: Mapped[str] = mapped_column(String(300), default="")
    role: Mapped[str] = mapped_column(String(20), index=True)
    # Technician who created this owner (or developer who created this staff account)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Profile photo as a small data URL (resized in the browser to 256 px)
    photo: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    # Family member of an owner: sees and uses that owner's controllers (can_control False = view only)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    can_control: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Summary email for owners: None = off, "daily" or "weekly"
    summary: Mapped[str | None] = mapped_column(String(10), nullable=True)
    last_summary_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # Two-step login (an authenticator app's 6-digit code after the password). The secret is set while it is being
    # turned on (pending) and kept once the first code worked; recovery codes are kept only as hashes.
    totp_secret: Mapped[str | None] = mapped_column(String(64), nullable=True)
    totp_pending: Mapped[str | None] = mapped_column(String(64), nullable=True)
    totp_on_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    totp_last_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    recovery_hashes: Mapped[list | None] = mapped_column(JSON, nullable=True)

    @property
    def two_step(self) -> bool:
        return bool(self.totp_on_at and self.totp_secret)


class Device(Base):
    """One ESP32 node. kind = 'sensor' (SN-xxxxxx) or 'motor' (MC-xxxxxx)."""
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    kind: Mapped[str] = mapped_column(String(10))
    tank_type: Mapped[str | None] = mapped_column(String(1), nullable=True)  # 'G' ground / 'O' overhead (sensors)
    motor_ctrl_id: Mapped[str | None] = mapped_column(String(40), nullable=True)  # sensors: controller they report to
    network_id: Mapped[int] = mapped_column(Integer, default=1)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    technician_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    key_hash: Mapped[str | None] = mapped_column(String(300), nullable=True)  # motor controllers: server key
    # The key before the last change. Still accepted until the controller reports with the new one, so a new key
    # that never reached the controller (USB write failed, cable pulled) doesn't cut it off.
    prev_key_hash: Mapped[str | None] = mapped_column(String(300), nullable=True)
    settings: Mapped[dict] = mapped_column(JSON, default=dict)  # thresholds / tank height / offset as last set
    status: Mapped[dict] = mapped_column(JSON, default=dict)  # last report from the controller
    fw_version: Mapped[str] = mapped_column(String(20), default="")
    location: Mapped[str] = mapped_column(String(200), default="")
    last_seen: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    installed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # Set when the Developer login flashes the firmware ("Programmed - not assigned" until an owner is set)
    programmed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    programmed_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # Added to command IDs sent to this controller. The controller remembers the newest ID it took (in flash) and
    # skips anything at or below it; after a new database the server's IDs start again at 1, so they are moved past it.
    cmd_base: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)

    owner = relationship("User", foreign_keys=[owner_id])
    technician = relationship("User", foreign_keys=[technician_id])


class Reading(Base):
    """One tank level reading, forwarded by the motor controller."""
    __tablename__ = "readings"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    sensor_id: Mapped[str] = mapped_column(String(40), index=True)
    tank_type: Mapped[str] = mapped_column(String(1))
    level: Mapped[float] = mapped_column(Float)
    distance_mm: Mapped[int] = mapped_column(Integer, default=0)
    flags: Mapped[int] = mapped_column(Integer, default=0)  # bit0 sensor error, bit1 overflow, bit2 not calibrated
    rssi: Mapped[int] = mapped_column(Integer, default=0)
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


class MeterSample(Base):
    """Readings of the optional energy meter (PZEM-004T) and flow meter on a motor controller (firmware 0.3.14+),
    kept about once a minute and whenever the motor starts or stops. kwh and litres are the meters' running totals
    (they can start again from 0 after a power cut; the usage sums only count increases)."""
    __tablename__ = "meter_samples"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    volts: Mapped[float | None] = mapped_column(Float, nullable=True)
    amps: Mapped[float | None] = mapped_column(Float, nullable=True)
    watts: Mapped[float | None] = mapped_column(Float, nullable=True)
    kwh: Mapped[float | None] = mapped_column(Float, nullable=True)
    lpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    litres: Mapped[float | None] = mapped_column(Float, nullable=True)


class MotorEvent(Base):
    """Motor switched ON or OFF, with the reason the firmware gave."""
    __tablename__ = "motor_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    motor_on: Mapped[bool] = mapped_column(Boolean)
    mode: Mapped[str] = mapped_column(String(20), default="")
    reason: Mapped[str] = mapped_column(String(120), default="")
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


class DeviceEvent(Base):
    """The controller's own event log (firmware 0.3.6+): motor ON/OFF, faults, Wi-Fi lost, restarts ...
    with the time it happened, also while it was offline."""
    __tablename__ = "device_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    n: Mapped[int] = mapped_column(Integer)  # the controller's event number
    text: Mapped[str] = mapped_column(String(200), default="")
    ts: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)  # when it happened
    time_known: Mapped[bool] = mapped_column(Boolean, default=True)  # False: the controller had no clock yet
    received_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Alert(Base):
    """Something an owner should know about one controller (motor fault, tank low, offline ...).
    Raised once when it starts, cleared when it ends; notifications go out when it is raised."""
    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(30))            # see alerts.KINDS
    subject: Mapped[str] = mapped_column(String(40), default="")  # e.g. the sensor ID, for per-sensor alerts
    level: Mapped[str] = mapped_column(String(10), default="warning")  # critical / warning
    text: Mapped[str] = mapped_column(String(300), default="")
    started_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    cleared_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    sent: Mapped[dict] = mapped_column(JSON, default=dict)   # channel -> "sent" / "failed: ..." / "not set up"


class Schedule(Base):
    """Owner's ON/OFF schedule. Max 4 per controller, same as firmware."""
    __tablename__ = "schedules"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    on_time: Mapped[str] = mapped_column(String(5))  # HH:MM
    off_time: Mapped[str] = mapped_column(String(5))
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Command(Base):
    """A serial-style command (e.g. 'SET LOW 30') queued for a controller.
    The controller picks it up on its next report over Wi-Fi (this is the OTA config path)."""
    __tablename__ = "commands"

    id: Mapped[int] = mapped_column(primary_key=True)
    controller_id: Mapped[str] = mapped_column(String(40), index=True)
    text: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(10), default="pending")  # pending / sent / done / failed
    result: Mapped[str] = mapped_column(String(200), default="")
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class Issue(Base):
    """Problem raised by an owner. Technician responds; escalated issues go to supporters."""
    __tablename__ = "issues"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    controller_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    title: Mapped[str] = mapped_column(String(150))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(15), default="open")  # open / in_progress / escalated / resolved
    technician_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # who raised it: "owner" (help request) or "technician" (request to a supporter)
    raised_by_role: Mapped[str | None] = mapped_column(String(20), nullable=True, default="owner")
    escalated_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    supporter_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)

    notes = relationship("IssueNote", order_by="IssueNote.id", cascade="all, delete-orphan")


class LoginSession(Base):
    """One login on one device. The access token names this session, so logging out (or a password change) ends it
    at once. The refresh token is kept only as a hash; it renews the access token until the session expires."""
    __tablename__ = "login_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    refresh_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class PasswordReset(Base):
    """A 6-digit code emailed for 'Forgot password'. Only its hash is kept; it expires and allows few tries."""
    __tablename__ = "password_resets"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    code_hash: Mapped[str] = mapped_column(String(300))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class EmailVerification(Base):
    """A 6-digit code emailed to check an address before an account is created for it. Only the hash is kept."""
    __tablename__ = "email_verifications"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(200), index=True)
    code_hash: Mapped[str] = mapped_column(String(300))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class IssueNote(Base):
    __tablename__ = "issue_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    issue_id: Mapped[int] = mapped_column(ForeignKey("issues.id"), index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    author_role: Mapped[str] = mapped_column(String(20))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class FirmwareBuild(Base):
    """One firmware made by the Developer login: code generated -> compiled -> uploaded to the PCB."""
    __tablename__ = "firmware_builds"

    id: Mapped[int] = mapped_column(primary_key=True)
    device_id: Mapped[str] = mapped_column(String(40), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # sensor / motor
    fw_version: Mapped[str] = mapped_column(String(20), default="")
    # generated / compiled / compile_failed / uploaded / upload_failed
    status: Mapped[str] = mapped_column(String(20), default="generated")
    message: Mapped[str] = mapped_column(Text, default="")
    bin_path: Mapped[str | None] = mapped_column(String(400), nullable=True)
    # The code as the developer last edited it (None = template with the device ID filled in)
    code: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Which firmware library version the code came from
    template_id: Mapped[int | None] = mapped_column(ForeignKey("firmware_templates.id"), nullable=True)
    # Update over Wi-Fi, step by step: building / sent / received / downloading / installed / confirmed,
    # or failed / rolled_back. ota_from = the version the controller ran before (to spot a rollback).
    ota_step: Mapped[str | None] = mapped_column(String(20), nullable=True)
    ota_from: Mapped[str | None] = mapped_column(String(20), nullable=True)
    ota_slot: Mapped[str | None] = mapped_column(String(10), nullable=True)   # app slot the new version runs from
    ota_test: Mapped[bool | None] = mapped_column(Boolean, nullable=True)     # rollback test: don't let it confirm
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)


class FirmwareTemplate(Base):
    """One version of the firmware source (.ino) in the firmware library. New builds use the active version
    of their device type; uploading a new version means no file on the server ever has to be edited."""
    __tablename__ = "firmware_templates"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), index=True)  # sensor / motor
    version: Mapped[str] = mapped_column(String(20))  # from #define FW_VERSION
    filename: Mapped[str] = mapped_column(String(120), default="")
    notes: Mapped[str] = mapped_column(Text, default="")  # what changed
    code: Mapped[str] = mapped_column(Text)
    sha: Mapped[str] = mapped_column(String(64), index=True)
    source: Mapped[str] = mapped_column(String(20), default="upload")  # built-in / upload
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)
    # Result of the last test build: "" (never), "ok", "failed"
    check_status: Mapped[str | None] = mapped_column(String(10), nullable=True, default="")
    check_message: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


class Rollout(Base):
    """A step-by-step firmware update over Wi-Fi (see rollout.py): a small first group, a watch period, then the rest.
    `devices` holds each controller's part: wave (1 = first group), state, the version it ran before, a message."""
    __tablename__ = "rollouts"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), default="motor")
    template_id: Mapped[int | None] = mapped_column(ForeignKey("firmware_templates.id"), nullable=True)
    version: Mapped[str] = mapped_column(String(20))
    first_pct: Mapped[int] = mapped_column(Integer, default=10)
    soak_min: Mapped[int] = mapped_column(Integer, default=30)
    state: Mapped[str] = mapped_column(String(10), default="first", index=True)   # first / watching / rest / done / stopped
    devices: Mapped[dict] = mapped_column(JSON, default=dict)
    base_url: Mapped[str] = mapped_column(String(300), default="")                 # where controllers download from
    reason: Mapped[str] = mapped_column(String(300), default="")
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    watch_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class AuditEvent(Base):
    """Who changed what, and when. One row for every change made through the web app (by any login) and for every
    login attempt. The actor is copied as it was (id, role, email), with no foreign key, so the history stays readable
    after an account is deleted. Secrets (passwords, keys) are never written here."""
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    actor_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    actor_role: Mapped[str] = mapped_column(String(20), default="")
    actor_name: Mapped[str] = mapped_column(String(200), default="")
    impersonator_id: Mapped[int | None] = mapped_column(Integer, nullable=True)   # an admin viewing as this user
    action: Mapped[str] = mapped_column(String(80))
    target_type: Mapped[str] = mapped_column(String(20), default="", index=True)  # user / device / request / ...
    target_id: Mapped[str] = mapped_column(String(60), default="", index=True)
    summary: Mapped[str] = mapped_column(String(300), default="")
    method: Mapped[str] = mapped_column(String(8), default="")
    path: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[int] = mapped_column(Integer, default=0)      # the HTTP answer: below 400 = done
    ip: Mapped[str] = mapped_column(String(64), default="")


class Announcement(Base):
    """A message from the admin, shown as a banner to the chosen logins (all of them when `roles` is empty)."""
    __tablename__ = "announcements"

    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str] = mapped_column(String(400))
    level: Mapped[str] = mapped_column(String(10), default="info")     # info / warning / critical
    roles: Mapped[list] = mapped_column(JSON, default=list)
    starts_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    ends_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Enquiry(Base):
    """A question sent from the form in the home page footer (no login). The admin reads them under Enquiries."""
    __tablename__ = "enquiries"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    contact: Mapped[str] = mapped_column(String(200))          # phone number or email, as typed
    topic: Mapped[str] = mapped_column(String(30), default="general")
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="new", index=True)   # new / done
    note: Mapped[str] = mapped_column(String(300), default="")                    # the admin's note
    ip: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    handled_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    handled_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)


class AppSetting(Base):
    """Settings the admin changes from the web app (home page figures, pump size for the estimates ...)."""
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)
    updated_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
