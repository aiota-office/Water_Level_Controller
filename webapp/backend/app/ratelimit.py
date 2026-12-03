"""Wrong-password limits, kept in memory (one server process, so nothing to share).

A limit counts failures inside a time window. After `max_failures` of them the key is locked until the oldest of
those failures is `window` old. Tries made while locked are not counted, so hammering the page does not extend the lock.
A correct password clears the (email, address) key.
"""
import math
import threading
import time
from collections import deque

from fastapi import HTTPException, Request

from . import config


class FailureLimiter:
    def __init__(self, max_failures: int, window_s: float):
        self.max_failures = max_failures
        self.window_s = window_s
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()

    def _recent(self, key: str, now: float) -> deque:
        q = self._hits.get(key)
        if q is None:
            return deque()
        while q and now - q[0] >= self.window_s:
            q.popleft()
        if not q:
            self._hits.pop(key, None)
        return q

    def wait_seconds(self, key: str) -> int:
        """0 when the key may try; otherwise how long until it may."""
        now = time.monotonic()
        with self._lock:
            q = self._recent(key, now)
            if len(q) < self.max_failures:
                return 0
            return max(1, math.ceil(q[-self.max_failures] + self.window_s - now))

    def fail(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._recent(key, now)
            q.append(now)
            self._hits[key] = q
            if len(self._hits) > 5000:   # forget stale keys so a flood of made-up emails cannot fill the memory
                for k in list(self._hits):
                    self._recent(k, now)

    def clear(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


def client_ip(request: Request) -> str:
    """The caller's address. Behind this PC's own proxy (the web app's dev server / the tunnel) the connection comes
    from 127.0.0.1, so then the address the proxy saw is used."""
    peer = request.client.host if request.client else "unknown"
    if peer in ("127.0.0.1", "::1"):
        fwd = request.headers.get("x-forwarded-for", "")
        if fwd.strip():
            return fwd.split(",")[0].strip()[:64]
    return peer


_WINDOW = config.LOGIN_LOCK_MINUTES * 60
by_account = FailureLimiter(config.LOGIN_MAX_FAILURES, _WINDOW)          # one email from one address
by_address = FailureLimiter(config.LOGIN_MAX_FAILURES * 6, _WINDOW)      # one address trying many emails
by_email = FailureLimiter(config.LOGIN_MAX_FAILURES * 4, _WINDOW)        # one email from many addresses


def _keys(email: str, ip: str) -> list[tuple[FailureLimiter, str]]:
    email = email.strip().lower()[:200]
    return [(by_account, f"{email}|{ip}"), (by_address, ip), (by_email, email)]


def check_login(email: str, ip: str) -> None:
    """Refuse (429) while this email / address is locked."""
    wait = max(limiter.wait_seconds(key) for limiter, key in _keys(email, ip))
    if wait:
        minutes = math.ceil(wait / 60)
        raise HTTPException(429, f"Too many wrong tries. Try again in {minutes} minute{'s' if minutes != 1 else ''}.",
                            headers={"Retry-After": str(wait)})


def login_failed(email: str, ip: str) -> None:
    for limiter, key in _keys(email, ip):
        limiter.fail(key)


def login_ok(email: str, ip: str) -> None:
    by_account.clear(f"{email.strip().lower()[:200]}|{ip}")


# Someone holding a login typing wrong "current passwords" into Change password (key: user ID)
password_check = FailureLimiter(config.LOGIN_MAX_FAILURES, _WINDOW)


# The public enquiry form: a few questions per address per hour (every send counts)
enquiry_limit = FailureLimiter(5, 3600)


def check_enquiry(ip: str) -> None:
    wait = enquiry_limit.wait_seconds(ip)
    if wait:
        minutes = math.ceil(wait / 60)
        raise HTTPException(429, f"You have sent several questions already. Please try again in {minutes} minute{'s' if minutes != 1 else ''}.",
                            headers={"Retry-After": str(wait)})
    enquiry_limit.fail(ip)


def reset_all() -> None:
    """For the tests."""
    for limiter in (by_account, by_address, by_email, password_check, enquiry_limit):
        limiter.reset()


def check_password_try(user_id: int) -> None:
    wait = password_check.wait_seconds(str(user_id))
    if wait:
        minutes = math.ceil(wait / 60)
        raise HTTPException(429, f"Too many wrong tries. Try again in {minutes} minute{'s' if minutes != 1 else ''}.",
                            headers={"Retry-After": str(wait)})
