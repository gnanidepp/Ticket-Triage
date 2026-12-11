from dataclasses import asdict
from fastapi import APIRouter, Depends, Request
from app.auth import is_auth_enforced, require_auth_if_enabled
from app.config import LIMITS, get_settings
from app.database import get_db_connection
from app.models import get_setting, purge_expired_tickets, set_setting
from app.rate_limit import general_limiter
from app.schemas import SettingsUpdate

router = APIRouter(
    prefix="/api/settings",
    tags=["settings"],
    dependencies=[Depends(general_limiter.check), Depends(require_auth_if_enabled)],
)


def _db_path_from_request(request: Request) -> str:
    return getattr(request.app.state, "db_path", None) or get_settings().database_path


@router.get("")
def get_app_settings(request: Request):
    settings = get_settings()
    override = getattr(request.app.state, "auth_override", None)
    with get_db_connection(_db_path_from_request(request)) as conn:
        raw = get_setting(conn, "data_retention_days")
    retention = int(raw) if raw else settings.data_retention_days

    return {
        "data_retention_days": retention,
        "auth_mode": "authenticated" if is_auth_enforced(override) else "local-dev",
        "limits": asdict(LIMITS),
        "ai_model": settings.gemini_model,
        "ai_configured": settings.has_gemini_api_key(),
    }


@router.patch("")
def update_app_settings(payload: SettingsUpdate, request: Request):
    settings = get_settings()
    override = getattr(request.app.state, "auth_override", None)
    with get_db_connection(_db_path_from_request(request)) as conn:
        if payload.data_retention_days is not None:
            set_setting(conn, "data_retention_days", str(payload.data_retention_days))
        raw = get_setting(conn, "data_retention_days")

    retention = int(raw) if raw else settings.data_retention_days
    return {
        "data_retention_days": retention,
        "auth_mode": "authenticated" if is_auth_enforced(override) else "local-dev",
    }


@router.post("/purge")
def purge_settings_tickets(request: Request):
    with get_db_connection(_db_path_from_request(request)) as conn:
        purged = purge_expired_tickets(conn)
    return {"purged_count": purged}
