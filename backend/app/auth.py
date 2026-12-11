import hashlib
import hmac
import os
import secrets
import threading
import time
from typing import Optional
from fastapi import HTTPException, Request
from app.config import get_settings

_SESSION_SECRET = secrets.token_bytes(32)
_COMPARE_KEY = secrets.token_bytes(32)
_SESSIONS_LOCK = threading.Lock()
_ACTIVE_SESSIONS: dict[str, float] = {}
_FAILED_LOGINS: dict[str, list[float]] = {}


def is_auth_enforced(auth_override: Optional[tuple[bool, str]] = None) -> bool:
    if auth_override is not None:
        return bool(auth_override[0] and auth_override[1].strip())
    return get_settings().is_auth_enforced()


def verify_passcode(candidate: str, expected: str) -> bool:
    # Length-invariant HMAC comparison prevents timing leaks on passcode length
    cand_digest = hmac.new(_COMPARE_KEY, candidate.encode("utf-8"), hashlib.sha256).digest()
    exp_digest = hmac.new(_COMPARE_KEY, expected.encode("utf-8"), hashlib.sha256).digest()
    return hmac.compare_digest(cand_digest, exp_digest) and len(expected) > 0


def issue_session_token() -> str:
    token = secrets.token_hex(32)
    sig = hmac.new(_SESSION_SECRET, token.encode("utf-8"), hashlib.sha256).hexdigest()
    full = f"{token}.{sig}"
    with _SESSIONS_LOCK:
        _ACTIVE_SESSIONS[full] = time.time() + 8 * 60 * 60
    return full


def revoke_session_token(token: str) -> None:
    with _SESSIONS_LOCK:
        _ACTIVE_SESSIONS.pop(token, None)


def check_login_lockout(client_ip: str) -> None:
    now = time.time()
    cutoff = now - 300.0
    with _SESSIONS_LOCK:
        attempts = [t for t in _FAILED_LOGINS.get(client_ip, []) if t > cutoff]
        _FAILED_LOGINS[client_ip] = attempts
        if len(attempts) >= 10:
            raise HTTPException(
                status_code=429,
                detail="Too many failed login attempts. Please wait 5 minutes before retrying.",
                headers={"Retry-After": "300"},
            )


def record_failed_login(client_ip: str) -> None:
    now = time.time()
    cutoff = now - 300.0
    with _SESSIONS_LOCK:
        attempts = [t for t in _FAILED_LOGINS.get(client_ip, []) if t > cutoff]
        attempts.append(now)
        _FAILED_LOGINS[client_ip] = attempts


def clear_failed_logins(client_ip: str) -> None:
    with _SESSIONS_LOCK:
        _FAILED_LOGINS.pop(client_ip, None)


def require_auth_if_enabled(request: Request) -> None:
    override = getattr(request.app.state, "auth_override", None)
    if not is_auth_enforced(override):
        return

    header = request.headers.get("authorization") or ""
    if not header.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Sign in with your operator passcode.",
        )

    token = header[len("Bearer ") :].strip()
    now = time.time()
    with _SESSIONS_LOCK:
        expires_at = _ACTIVE_SESSIONS.get(token)
        if expires_at is None or expires_at < now:
            _ACTIVE_SESSIONS.pop(token, None)
            raise HTTPException(
                status_code=401,
                detail="Session expired or invalid. Please sign in again.",
            )


def reset_auth_state_for_tests() -> None:
    with _SESSIONS_LOCK:
        _ACTIVE_SESSIONS.clear()
        _FAILED_LOGINS.clear()
