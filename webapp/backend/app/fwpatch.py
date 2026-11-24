"""Fast per-board firmware: put a device ID into an already built ESP32 app image.

Every board of one firmware version runs the same program; only the text in #define DEVICE_ID differs.
So each library version is compiled once with a fixed-width placeholder ID (the "base build"), and a
board's firmware is that image with the placeholder replaced by its ID, padded with zero bytes.
The image's checksum and SHA-256 are then recomputed and esptool must confirm both are valid,
otherwise the patched file is never used. This takes about a second instead of several minutes.

ESP32 app image layout (esptool): 8-byte header (magic 0xE9, segment count, ...) + 16-byte extended
header (last byte = "SHA-256 appended") + segments (8-byte header: load address, length; then data) +
padding to 16 bytes minus one + 1 checksum byte (0xEF XOR every segment byte) + optional 32-byte SHA-256
of everything before it.
"""
import hashlib
import re
import struct
import subprocess
from pathlib import Path

from . import config

PLACEHOLDER = "ID#PLACEHOLDR15"  # 15 characters = the longest device ID allowed (2 letters, dash, 12)
assert len(PLACEHOLDER) == 15


class PatchError(Exception):
    pass


def _layout(data: bytes) -> tuple[list[tuple[int, int]], int, bool]:
    """Segment (start, end) ranges, checksum position, and whether a SHA-256 is appended."""
    if len(data) < 24 or data[0] != 0xE9:
        raise PatchError("not an ESP32 app image")
    count = data[1]
    hash_appended = data[23] == 1
    pos = 24
    segments = []
    for _ in range(count):
        if pos + 8 > len(data):
            raise PatchError("image is cut short")
        _addr, length = struct.unpack_from("<II", data, pos)
        pos += 8
        segments.append((pos, pos + length))
        pos += length
    checksum_pos = pos + (15 - pos % 16)
    if checksum_pos >= len(data):
        raise PatchError("image has no checksum byte")
    return segments, checksum_pos, hash_appended


def _checksum(data: bytes, segments) -> int:
    x = 0xEF
    for start, end in segments:
        # XOR of a byte run, done 8 bytes at a time
        chunk = data[start:end]
        n = len(chunk) // 8 * 8
        acc = 0
        for (v,) in struct.iter_unpack("<Q", chunk[:n]):
            acc ^= v
        for i in range(8):
            x ^= (acc >> (8 * i)) & 0xFF
        for b in chunk[n:]:
            x ^= b
    return x


def set_device_id(app_image: bytes, device_id: str) -> bytes:
    if not re.fullmatch(r"(SN|MC)-[A-Z0-9]{2,12}", device_id):
        raise PatchError(f"bad device ID {device_id!r}")
    needle = PLACEHOLDER.encode() + b"\0"
    if app_image.count(needle) < 1:
        raise PatchError("the base build has no ID placeholder")
    data = bytearray(app_image.replace(needle, device_id.encode().ljust(len(needle), b"\0")))
    segments, ck, hashed = _layout(bytes(data))
    data[ck] = _checksum(bytes(data), segments)
    if hashed:
        if ck + 33 > len(data):
            raise PatchError("image has no room for its SHA-256")
        data[ck + 1:ck + 33] = hashlib.sha256(bytes(data[:ck + 1])).digest()
    return bytes(data)


def verify_image(path: Path) -> tuple[bool, str]:
    """esptool's own check of the patched file: checksum and validation hash must both be valid."""
    try:
        r = subprocess.run([config.ESPTOOL, "image-info", str(path)], capture_output=True, text=True, timeout=60)
    except (FileNotFoundError, subprocess.TimeoutExpired) as e:
        return False, f"esptool image-info failed: {e}"
    out = r.stdout + r.stderr
    ok = r.returncode == 0 and re.search(r"Checksum:.*\(valid\)", out) and \
        (re.search(r"Validation hash:.*\(valid\)", out, re.IGNORECASE) or "Validation hash" not in out)
    return bool(ok), out.strip()


def merge_full_image(parts: list[tuple[int, Path]], out: Path) -> bool:
    """One 4 MB image (bootloader + partitions + boot_app0 + app) for blank boards."""
    args = [config.ESPTOOL, "--chip", "esp32", "merge-bin", "-o", str(out), "--pad-to-size", "4MB"]
    for addr, p in parts:
        args += [hex(addr), str(p)]
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=60).returncode == 0
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return False
