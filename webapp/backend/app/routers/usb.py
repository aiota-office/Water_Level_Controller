"""USB ports on the server PC, for when the browser can't open USB itself (Firefox, Safari, embedded browsers).
Only useful when the board is plugged into the same PC that runs this server.
Ports come from the Windows registry; reading and flashing use the esptool that comes with the ESP32 core."""
import json
import re
from contextlib import contextmanager
import socket
import subprocess
import sys
import threading
import time

from fastapi import APIRouter, Depends, HTTPException

from .. import config
from ..deps import require_roles
from ..models import User
from ..schemas import UsbCommandsIn, UsbPortIn, UsbReadIdIn

router = APIRouter(prefix="/usb", tags=["usb on the server"])
staff = require_roles("developer", "technician", "supporter")


def run_esptool(args: list[str], timeout: int = 60) -> tuple[bool, str]:
    try:
        r = subprocess.run([config.ESPTOOL, *args], capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        raise HTTPException(503, "esptool not found. Install the ESP32 core in Arduino IDE, or set ESPTOOL in backend/.env.")
    except subprocess.TimeoutExpired:
        return False, f"esptool took longer than {timeout} s"
    return r.returncode == 0, (r.stdout + "\n" + r.stderr).strip()


# Windows driver name (from the registry) -> what the USB chip is
_DRIVERS = (("silabser", "CP210x USB"), ("ch341", "CH340 USB"), ("wch", "CH340 USB"), ("vcp", "FTDI USB"),
            ("usbser", "USB serial"), ("ftdi", "FTDI USB"))


def _windows_ports() -> list[dict]:
    import winreg
    out = []
    try:
        key = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DEVICEMAP\SERIALCOMM")
    except OSError:
        return out  # no serial ports at all
    with key:
        i = 0
        while True:
            try:
                device, port, _ = winreg.EnumValue(key, i)
            except OSError:
                break
            i += 1
            dev = device.lower()
            label = next((name for k, name in _DRIVERS if k in dev), "")
            out.append({"port": port, "label": label or "Serial port", "usb": bool(label)})
    return out


def _unix_ports() -> list[dict]:
    from glob import glob
    return [{"port": p, "label": "USB serial", "usb": True}
            for p in sorted(glob("/dev/ttyUSB*") + glob("/dev/ttyACM*") + glob("/dev/cu.usbserial*") + glob("/dev/cu.SLAB*"))]


@router.get("/ports")
def ports(_user: User = Depends(staff)):
    """Serial ports on the server PC (USB boards show as COMx on Windows). USB adapters are listed first."""
    out = _windows_ports() if sys.platform == "win32" else _unix_ports()
    out.sort(key=lambda p: (not p["usb"], int(re.sub(r"\D", "", p["port"]) or 0), p["port"]))
    return out


# ---------- talking to the board's firmware over the serial port (no bootloader, no reset) ----------
_port_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def _lock_for(port: str) -> threading.Lock:
    with _locks_guard:
        return _port_locks.setdefault(port.upper(), threading.Lock())


@contextmanager
def port_lock(port: str):
    """Hold the port for esptool, so a firmware upload and a USB command never use it at the same time."""
    lock = _lock_for(port)
    if not lock.acquire(timeout=30):
        raise HTTPException(409, f"{port} is busy with another USB action. Try again in a moment.")
    try:
        yield
    finally:
        lock.release()


def _hide_secret(text: str) -> str:
    up = text.upper()
    if up.startswith("SET PASS"):
        return "SET PASS ********"
    if up.startswith("SET KEY"):
        return "SET KEY ********"
    if up.startswith("SET MQTTPASS"):
        return "SET MQTTPASS ********"
    return text


class _Board:
    """The board's text console at 115200 baud: the same commands as the Arduino Serial Monitor."""

    def __init__(self, port: str):
        try:
            import serial  # pyserial
        except ImportError:
            raise HTTPException(503, "pyserial is missing on the server. Run: pip install pyserial")
        self.lock = _lock_for(port)
        if not self.lock.acquire(timeout=20):
            raise HTTPException(409, f"{port} is busy with another request. Try again in a moment.")
        s = serial.Serial()
        s.port, s.baudrate, s.timeout = port, 115200, 0.1
        s.dtr = False  # keep DTR/RTS released so opening the port doesn't reset the ESP32
        s.rts = False
        try:
            s.open()
        except serial.SerialException as e:
            self.lock.release()
            text = str(e)
            low = text.lower()
            if "denied" in low or "busy" in low or "permissionerror" in low:
                raise HTTPException(409, f"{port} is already open in another program. Close Arduino Serial Monitor, "
                                         "any other tab using USB, or the 'USB in this browser' connection, then try again.")
            if "filenotfound" in low or "cannot find" in low or "could not open" in low:
                raise HTTPException(404, f"{port} not found. Is the board plugged in? Press Refresh to list the ports.")
            raise HTTPException(500, f"Couldn't open {port}: {text}")
        self.s = s
        self.buf = b""
        self.log: list[str] = []
        time.sleep(0.3)
        s.write(b"\n")  # ends any half-typed line on the board, so the first command is read cleanly
        s.flush()
        time.sleep(0.1)
        s.reset_input_buffer()

    def close(self):
        try:
            self.s.close()
        finally:
            self.lock.release()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _lines(self, until: float):
        """Yield complete lines until the deadline."""
        while time.monotonic() < until:
            chunk = self.s.read(256)
            if chunk:
                self.buf += chunk
            while b"\n" in self.buf:
                raw, self.buf = self.buf.split(b"\n", 1)
                line = raw.decode("utf-8", "replace").rstrip("\r")
                self.log.append(f"<- {line}")
                yield line

    def write(self, text: str):
        self.log.append(f"-> {_hide_secret(text)}")
        self.s.write((text + "\n").encode())
        self.s.flush()

    def command(self, text: str, timeout: float = 4.0) -> tuple[bool, str]:
        """Send one command; wait for the firmware's 'OK ...' / 'ERR ...' line.

        A board that was busy (a measurement, a radio retry) can answer late. A "SET KEY value" is therefore only
        accepted with an "OK KEY = ..." reply, so a late answer to the previous command is never mistaken for this
        one, and if nothing arrives the command is sent once more (SET commands can safely be repeated)."""
        m = re.match(r"^\s*SET\s+(\S+)", text, re.I)
        want = re.compile(rf"^OK\s+{re.escape(m.group(1))}\b", re.I) if m else None
        for attempt in range(2 if m else 1):
            self.write(text)
            for line in self._lines(time.monotonic() + (timeout if attempt == 0 else timeout + 2)):
                t = line.strip()
                if not re.match(r"^(OK|ERR)\b", t):
                    continue
                if t.startswith("OK") and want is not None and not want.match(t):
                    continue                          # an answer to an earlier command, arriving late
                return t.startswith("OK"), t
        return False, "no reply (is this the right board, and is its firmware running?)"

    def json(self, timeout: float = 2.5) -> dict | None:
        """Ask for the one-line JSON status. Tries three times in case the board was still starting up."""
        for attempt in range(3):
            self.write("JSON")
            for line in self._lines(time.monotonic() + timeout):
                t = line.strip()
                if t.startswith("{") and t.endswith("}"):
                    try:
                        return json.loads(t)
                    except ValueError:
                        continue
            if attempt < 2:
                self.s.write(b"\n")
                time.sleep(0.5)
        return None


@router.post("/serial")
def serial_commands(body: UsbCommandsIn, _user: User = Depends(staff)):
    """Write commands to the board plugged into this PC, one by one, like typing them in the Serial Monitor."""
    results = []
    with _Board(body.port) as b:
        for cmd in body.commands:
            ok, reply = b.command(cmd, timeout=10.0 if cmd.strip().upper() == "CALIBRATE" else 4.0)
            results.append({"cmd": _hide_secret(cmd), "ok": ok, "reply": reply})
        log = b.log
    return {"ok": all(r["ok"] for r in results), "results": results, "log": log[-300:]}


@router.post("/status")
def serial_status(body: UsbPortIn, _user: User = Depends(staff)):
    """The board's live status (its JSON line): device ID, levels, motor, Wi-Fi, linked sensors."""
    with _Board(body.port) as b:
        data = b.json()
        log = b.log
    if data is None:
        raise HTTPException(504, "The board didn't answer. Check the USB cable, that the firmware is flashed, "
                                 "and that nothing else (Arduino Serial Monitor) has the port open.")
    return {"status": data, "log": log[-100:]}


@router.post("/read-id")
def read_id(body: UsbReadIdIn, _user: User = Depends(staff)):
    """The board's device ID. First asks the running firmware (fast, no reset); if the firmware doesn't
    answer, reads the chip MAC with esptool and turns it into the same ID the firmware makes."""
    prefix = "MC" if body.kind == "motor" else "SN"
    data = None
    try:
        with _Board(body.port) as b:
            data = b.json(timeout=1.5)
    except HTTPException as e:
        if e.status_code in (404, 409):
            raise
    if data and data.get("deviceId"):
        dev_kind = data.get("device")
        warning = ""
        if dev_kind and dev_kind != body.kind:
            names = {"motor": "motor controller", "sensor": "sensor node"}
            warning = f"This board runs the {names.get(dev_kind, dev_kind)} firmware, not the {names[body.kind]} firmware."
        return {"device_id": data["deviceId"].upper(), "mac": "", "chip": "ESP32", "source": "firmware",
                "kind": dev_kind, "warning": warning, "status": data}

    from .firmware import _esptool_hint
    with port_lock(body.port):
        ok, log = run_esptool(["--port", body.port, "read-mac"], timeout=60)
    macs = re.findall(r"^MAC:\s*([0-9a-fA-F:]{17})", log, re.MULTILINE)
    if not ok or not macs:
        raise HTTPException(500, "Couldn't read the chip. " + _esptool_hint(log))
    mac = macs[0].lower()
    chip = (re.search(r"Chip is ([^\r\n]+)", log) or re.search(r"Chip type:\s*([^\r\n]+)", log))
    return {"device_id": f"{prefix}-{''.join(mac.split(':')[3:]).upper()}", "mac": mac,
            "chip": chip.group(1).strip() if chip else "ESP32", "source": "chip", "warning": ""}


# ---------- Wi-Fi networks near this PC (so the technician can tap one instead of typing its name) ----------

def _parse_netsh(text: str) -> list[dict]:
    """Rows (one per access point) from `netsh wlan show networks mode=bssid`."""
    rows, ssid, auth, ap = [], None, "", None
    for line in text.splitlines():
        m = re.match(r"^\s*SSID\s+\d+\s*:\s?(.*)$", line)
        if m:
            ssid, auth, ap = m.group(1).strip(), "", None
            continue
        if ssid is None:
            continue
        key, _, val = line.partition(":")
        key, val = key.strip().lower(), val.strip()
        if key == "authentication":
            auth = val
        elif re.match(r"^bssid\s+\d+$", key):
            ap = {"ssid": ssid, "auth": auth, "signal": 0, "channel": 0, "band": ""}
            rows.append(ap)
        elif ap is not None and key == "signal":
            ap["signal"] = int(re.sub(r"\D", "", val) or 0)
        elif ap is not None and key == "channel":
            ap["channel"] = int(re.sub(r"\D", "", val) or 0)
        elif ap is not None and key == "band":
            ap["band"] = val
    return rows


def _parse_nmcli(text: str) -> list[dict]:
    rows = []
    for line in text.splitlines():
        parts = re.split(r"(?<!\\):", line)
        if len(parts) < 4:
            continue
        ssid, signal, chan, sec = (x.replace("\\:", ":") for x in parts[:4])
        rows.append({"ssid": ssid, "auth": sec or "Open", "signal": int(signal or 0), "channel": int(chan or 0), "band": ""})
    return rows


def scan_wifi() -> list[dict]:
    """Networks this PC's Wi-Fi adapter can see, merged by name. ESP32 controllers only work on 2.4 GHz
    (channels 1-14), so each network says which bands it was seen on."""
    if sys.platform.startswith("win"):
        r = subprocess.run(["netsh", "wlan", "show", "networks", "mode=bssid"], capture_output=True, text=True,
                           timeout=15, encoding="utf-8", errors="replace")
        if r.returncode != 0 or "SSID" not in r.stdout:
            raise HTTPException(503, (r.stdout + r.stderr).strip()[:200] or "This PC has no Wi-Fi adapter turned on.")
        rows = _parse_netsh(r.stdout)
        # Windows' list can leave out the access point this PC is on (and its band), so add it from the interface info
        try:
            cur = subprocess.run(["netsh", "wlan", "show", "interfaces"], capture_output=True, text=True, timeout=10,
                                 encoding="utf-8", errors="replace").stdout
            info = {}
            for line in cur.splitlines():
                k, _, v = line.partition(":")
                info.setdefault(k.strip().lower(), v.strip())
            if info.get("ssid") and info.get("state", "").lower() == "connected":
                rows.append({"ssid": info["ssid"], "auth": info.get("authentication", "x"), "band": info.get("band", ""),
                             "signal": int(re.sub(r"\D", "", info.get("signal", "")) or 0),
                             "channel": int(re.sub(r"\D", "", info.get("channel", "")) or 0)})
        except Exception:  # noqa: BLE001 - the scan list alone is still useful
            pass
    elif sys.platform.startswith("linux"):
        r = subprocess.run(["nmcli", "-t", "-f", "SSID,SIGNAL,CHAN,SECURITY", "dev", "wifi", "list"], capture_output=True,
                           text=True, timeout=20)
        if r.returncode != 0:
            raise HTTPException(503, "Couldn't scan: " + (r.stderr.strip()[:200] or "nmcli failed"))
        rows = _parse_nmcli(r.stdout)
    else:
        raise HTTPException(501, "Scanning for Wi-Fi networks is supported on Windows and Linux. Type the name instead.")
    nets: dict[str, dict] = {}
    for row in rows:
        if not row["ssid"]:
            continue            # hidden network
        n = nets.setdefault(row["ssid"], {"ssid": row["ssid"], "sig24": -1, "sig5": -1, "secure": False})
        is24 = row["band"].startswith("2.4") if row["band"] else 0 < row["channel"] <= 14
        k = "sig24" if is24 else "sig5"
        n[k] = max(n[k], row["signal"])
        n["secure"] = n["secure"] or row["auth"].strip().lower() not in ("open", "")
    out = [{"ssid": n["ssid"], "signal": max(n["sig24"], 0) if n["sig24"] >= 0 else max(n["sig5"], 0), "secure": n["secure"],
            "ghz24": n["sig24"] >= 0, "ghz5": n["sig5"] >= 0} for n in nets.values()]
    out.sort(key=lambda n: (not n["ghz24"], -n["signal"], n["ssid"].lower()))
    return out


@router.get("/wifi-scan")
def wifi_scan(_user: User = Depends(staff)):
    """Wi-Fi networks near the PC that runs this server. A controller next to this PC hears about the same ones."""
    return {"networks": scan_wifi(), "source": "this PC"}


@router.get("/server-info")
def server_info(_user: User = Depends(staff)):
    """Addresses of this PC on the local network: the motor controller posts its status to one of them."""
    ips: list[str] = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    try:  # the address used to reach the router is the most likely right one
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            best = s.getsockname()[0]
            if best in ips:
                ips.remove(best)
            ips.insert(0, best)
    except OSError:
        pass
    from .. import mqtt_bridge
    return {"urls": [f"http://{ip}:8000" for ip in ips], "port": 8000, "mqtt": mqtt_bridge.info()}
