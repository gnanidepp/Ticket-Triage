from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Callable, Optional
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import BaseHTTPMiddleware
from app.config import LIMITS, get_settings
from app.database import init_db
from app.routes.auth import router as auth_router
from app.routes.dashboard import router as dashboard_router
from app.routes.datasets import router as datasets_router
from app.routes.security_eval import router as security_eval_router
from app.routes.settings import router as settings_router
from app.routes.tickets import router as tickets_router

ROOT_DIR = Path(__file__).resolve().parents[2]
DIST_DIR = ROOT_DIR / "dist"


class SecurityHeadersAndSizeLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > LIMITS.MAX_JSON_BODY_BYTES:
                    return JSONResponse(
                        status_code=413,
                        content={"error": "Request payload exceeds maximum allowed size."},
                    )
            except ValueError:
                pass

        body = await request.body()
        if len(body) > LIMITS.MAX_JSON_BODY_BYTES:
            return JSONResponse(
                status_code=413,
                content={"error": "Request payload exceeds maximum allowed size."},
            )

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        return response


def create_app(
    *,
    db_path: Optional[str] = None,
    analyzer: Optional[Callable[..., Any]] = None,
    auth_override: Optional[tuple[bool, str]] = None,
    disable_rate_limit: bool = False,
) -> FastAPI:
    settings = get_settings()
    resolved_db_path = db_path or settings.database_path

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db(resolved_db_path)
        yield

    app = FastAPI(
        title="Secure AI Ticket Triage Assistant API",
        version="2.0.0",
        lifespan=lifespan,
    )
    app.state.db_path = resolved_db_path
    app.state.analyzer = analyzer
    app.state.auth_override = auth_override
    app.state.disable_rate_limit = disable_rate_limit

    app.add_middleware(SecurityHeadersAndSizeLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.parsed_allowed_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request: Request, exc: HTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.detail if isinstance(exc.detail, str) else "Request failed."},
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_request: Request, exc: RequestValidationError):
        errors = exc.errors()
        is_json_decode = any(err.get("type") == "json_invalid" for err in errors)
        if is_json_decode:
            return JSONResponse(
                status_code=400,
                content={"error": "Malformed JSON request body."},
            )
        details = [
            {
                "field": ".".join(str(p) for p in err.get("loc", []) if p != "body") or "body",
                "message": err.get("msg", "Invalid value"),
            }
            for err in errors
        ]
        return JSONResponse(
            status_code=400,
            content={"error": "Invalid request payload", "details": details},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, _exc: Exception):
        return JSONResponse(
            status_code=500,
            content={"error": "Internal server error."},
        )

    app.include_router(dashboard_router)
    app.include_router(auth_router)
    app.include_router(tickets_router)
    app.include_router(datasets_router)
    app.include_router(security_eval_router)
    app.include_router(settings_router)

    # Serve compiled React SPA in production (when dist/ is present and not running unit tests against /api)
    assets_dir = DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    src_assets_dir = DIST_DIR / "src" / "assets"
    if src_assets_dir.is_dir():
        app.mount("/src/assets", StaticFiles(directory=str(src_assets_dir)), name="src-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            return JSONResponse(status_code=404, content={"error": "API endpoint not found."})
        index_file = DIST_DIR / "index.html"
        if index_file.is_file():
            return FileResponse(str(index_file))
        return JSONResponse(
            status_code=404,
            content={"error": "Frontend build not found. Run npm run build or use Vite dev server."},
        )

    return app


app = create_app()
