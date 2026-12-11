from fastapi import APIRouter, Depends, HTTPException, Request
from app.auth import (
    check_login_lockout,
    clear_failed_logins,
    is_auth_enforced,
    issue_session_token,
    record_failed_login,
    revoke_session_token,
    verify_passcode,
)
from app.config import get_settings
from app.rate_limit import general_limiter
from app.schemas import LoginRequest

router = APIRouter(prefix="/api/auth", tags=["auth"], dependencies=[Depends(general_limiter.check)])


@router.post("/login")
def login(payload: LoginRequest, request: Request):
    override = getattr(request.app.state, "auth_override", None)
    if not is_auth_enforced(override):
        return {"auth_mode": "local-dev", "authenticated": True, "token": None}

    client_ip = request.client.host if request.client else "unknown"
    check_login_lockout(client_ip)

    expected = override[1] if override is not None else get_settings().admin_passcode
    candidate = payload.passcode or ""

    if not candidate or not verify_passcode(candidate, expected):
        record_failed_login(client_ip)
        raise HTTPException(status_code=401, detail="Invalid operator passcode.")

    clear_failed_logins(client_ip)
    token = issue_session_token()
    return {"auth_mode": "authenticated", "authenticated": True, "token": token}


@router.post("/logout")
def logout(request: Request):
    header = request.headers.get("authorization") or ""
    if header.startswith("Bearer "):
        revoke_session_token(header[len("Bearer ") :].strip())
    return {"ok": True}
