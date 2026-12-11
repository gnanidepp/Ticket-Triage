from typing import Optional
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from app.auth import is_auth_enforced, require_auth_if_enabled
from app.config import get_settings
from app.database import get_db_connection
from app.models import get_dashboard_stats, utc_now_iso
from app.rate_limit import general_limiter

router = APIRouter(prefix="/api", tags=["dashboard"])


def _db_path_from_request(request: Request) -> str:
    return getattr(request.app.state, "db_path", None) or get_settings().database_path


@router.get("/dashboard", dependencies=[Depends(general_limiter.check), Depends(require_auth_if_enabled)])
def get_dashboard(
    request: Request,
    category: Optional[str] = Query(default=None),
    priority: Optional[str] = Query(default=None),
    sentiment: Optional[str] = Query(default=None),
    team: Optional[str] = Query(default=None),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
):
    with get_db_connection(_db_path_from_request(request)) as conn:
        stats = get_dashboard_stats(
            conn,
            category=category,
            priority=priority,
            sentiment=sentiment,
            team=team,
            date_from=date_from,
            date_to=date_to,
        )
    stats["recent_tickets"] = [t.model_dump() for t in stats["recent_tickets"]]
    return stats


@router.get("/health", dependencies=[Depends(general_limiter.check)])
def health(request: Request):
    settings = get_settings()
    override = getattr(request.app.state, "auth_override", None)
    auth_mode = "authenticated" if is_auth_enforced(override) else "local-dev"
    try:
        with get_db_connection(_db_path_from_request(request)) as conn:
            stats = get_dashboard_stats(conn)
        return {
            "status": "ok",
            "backend": "fastapi",
            "database": "connected",
            "ai_configured": settings.has_gemini_api_key(),
            "auth_mode": auth_mode,
            "total_tickets": stats["summary"]["total_tickets"],
            "timestamp": utc_now_iso(),
        }
    except Exception:
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "backend": "fastapi",
                "database": "error",
                "ai_configured": settings.has_gemini_api_key(),
                "auth_mode": auth_mode,
                "timestamp": utc_now_iso(),
            },
        )
