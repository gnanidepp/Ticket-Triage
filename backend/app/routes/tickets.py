import json
import queue
import re
import threading
from typing import Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from app.auth import require_auth_if_enabled
from app.config import get_settings
from app.database import get_db_connection
from app.models import get_ticket_audit_log, get_ticket_by_id, list_tickets, update_ticket_with_audit
from app.rate_limit import ai_limiter, general_limiter
from app.schemas import BatchCsvRequest, CATEGORY_TO_TEAM, TicketInput, TicketUpdate
from app.services.classification_service import triage_csv_batch, triage_single_ticket
from app.services.gemini_service import (
    GeminiConfigError,
    GeminiUpstreamError,
    GeminiValidationError,
)
from app.services.security_service import escape_csv_cell, inspect_output_safety_detailed

router = APIRouter(
    prefix="/api",
    tags=["tickets"],
    dependencies=[Depends(general_limiter.check), Depends(require_auth_if_enabled)],
)

TICKET_ID_PARAM_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def _db_path_from_request(request: Request) -> str:
    return getattr(request.app.state, "db_path", None) or get_settings().database_path


def _validate_ticket_id(ticket_id: str) -> None:
    if not TICKET_ID_PARAM_RE.fullmatch(ticket_id):
        raise HTTPException(status_code=400, detail="Invalid ticket_id format.")


@router.post("/triage", dependencies=[Depends(ai_limiter.check)])
def triage_ticket(payload: TicketInput, request: Request):
    db_path = _db_path_from_request(request)
    analyzer = getattr(request.app.state, "analyzer", None)
    with get_db_connection(db_path) as conn:
        try:
            record, is_dup, retried = triage_single_ticket(conn, payload, analyzer=analyzer)
            status_code = 200 if is_dup else 201
            return JSONResponse(
                status_code=status_code,
                content={
                    "ticket": record.model_dump(),
                    "duplicate": is_dup,
                    "retried": retried,
                },
            )
        except GeminiUpstreamError as exc:
            headers = {"Retry-After": str(exc.retry_after_seconds)} if exc.retry_after_seconds else None
            return JSONResponse(status_code=exc.status, content={"error": str(exc)}, headers=headers)
        except (GeminiConfigError, GeminiValidationError) as exc:
            return JSONResponse(status_code=exc.status, content={"error": str(exc)})
        except Exception as exc:
            return JSONResponse(
                status_code=500,
                content={"error": "Unable to classify ticket at this time."},
            )


@router.post("/triage/batch", dependencies=[Depends(ai_limiter.check)])
def triage_batch(payload: BatchCsvRequest, request: Request):
    if not payload.csv_text.strip():
        raise HTTPException(status_code=400, detail="CSV content cannot be empty.")

    db_path = _db_path_from_request(request)
    analyzer = getattr(request.app.state, "analyzer", None)
    with get_db_connection(db_path) as conn:
        try:
            return triage_csv_batch(
                conn,
                payload.csv_text,
                column_mapping=payload.column_mapping,
                analyzer=analyzer,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/triage/batch/stream", dependencies=[Depends(ai_limiter.check)])
def triage_batch_stream(payload: BatchCsvRequest, request: Request):
    if not payload.csv_text.strip():
        raise HTTPException(status_code=400, detail="CSV content cannot be empty.")

    db_path = _db_path_from_request(request)
    analyzer = getattr(request.app.state, "analyzer", None)
    event_queue: queue.Queue[Optional[str]] = queue.Queue()

    def _worker() -> None:
        try:
            with get_db_connection(db_path) as conn:
                summary = triage_csv_batch(
                    conn,
                    payload.csv_text,
                    column_mapping=payload.column_mapping,
                    on_progress=lambda evt: event_queue.put(json.dumps(evt) + "\n"),
                    analyzer=analyzer,
                )
            event_queue.put(json.dumps({"type": "complete", "summary": summary}) + "\n")
        except Exception as exc:
            msg = str(exc) or "Invalid CSV batch request."
            event_queue.put(json.dumps({"type": "error", "error": msg}) + "\n")
        finally:
            event_queue.put(None)

    threading.Thread(target=_worker, daemon=True).start()

    def _stream():
        while True:
            item = event_queue.get()
            if item is None:
                break
            yield item

    return StreamingResponse(
        _stream(),
        media_type="application/x-ndjson; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/tickets")
def get_tickets_list(
    request: Request,
    category: Optional[str] = Query(default=None),
    priority: Optional[str] = Query(default=None),
    sentiment: Optional[str] = Query(default=None),
    team: Optional[str] = Query(default=None),
    requires_review: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    with get_db_connection(_db_path_from_request(request)) as conn:
        tickets, total = list_tickets(
            conn,
            category=category,
            priority=priority,
            sentiment=sentiment,
            team=team,
            requires_review=requires_review,
            search=search,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
    return {"tickets": [t.model_dump() for t in tickets], "total": total}


@router.get("/tickets/export")
def export_tickets_csv(
    request: Request,
    category: Optional[str] = Query(default=None),
    priority: Optional[str] = Query(default=None),
    sentiment: Optional[str] = Query(default=None),
    team: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
):
    with get_db_connection(_db_path_from_request(request)) as conn:
        tickets, _ = list_tickets(
            conn,
            category=category,
            priority=priority,
            sentiment=sentiment,
            team=team,
            search=search,
            limit=500,
        )

    headers = [
        "ticket_id",
        "subject",
        "body",
        "category",
        "priority",
        "sentiment",
        "team",
        "reply",
        "requires_review",
        "review_reason",
        "manually_corrected",
        "created_at",
        "updated_at",
    ]

    rows = [
        ",".join(
            escape_csv_cell(v)
            for v in (
                t.ticket_id,
                t.subject,
                t.body,
                t.category,
                t.priority,
                t.sentiment,
                t.team,
                t.reply,
                "true" if t.requires_review else "false",
                t.review_reason or "",
                "true" if t.manually_corrected else "false",
                t.created_at,
                t.updated_at,
            )
        )
        for t in tickets
    ]

    csv_output = "\n".join([",".join(headers), *rows])
    return Response(
        content=csv_output,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="triaged-tickets-export.csv"'
        },
    )


@router.get("/tickets/{ticket_id}")
def get_ticket(ticket_id: str, request: Request):
    _validate_ticket_id(ticket_id)
    with get_db_connection(_db_path_from_request(request)) as conn:
        ticket = get_ticket_by_id(conn, ticket_id)
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    return {"ticket": ticket.model_dump()}


@router.get("/tickets/{ticket_id}/audit")
def get_ticket_audit(ticket_id: str, request: Request):
    _validate_ticket_id(ticket_id)
    with get_db_connection(_db_path_from_request(request)) as conn:
        ticket = get_ticket_by_id(conn, ticket_id)
        if not ticket:
            raise HTTPException(status_code=404, detail="Ticket not found.")
        entries = get_ticket_audit_log(conn, ticket_id)
    return {"ticket_id": ticket_id, "entries": entries}


@router.patch("/tickets/{ticket_id}")
def update_ticket(ticket_id: str, payload: TicketUpdate, request: Request):
    _validate_ticket_id(ticket_id)
    updates: dict[str, Any] = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No update fields supplied.")

    if "category" in updates and "team" not in updates:
        updates["team"] = CATEGORY_TO_TEAM[updates["category"]]

    if "reply" in updates and updates["reply"] is not None:
        safe, _reasons, sanitized = inspect_output_safety_detailed(updates["reply"])
        if not safe:
            raise HTTPException(
                status_code=400,
                detail="Reply update contains prohibited script tags or secret patterns.",
            )
        updates["reply"] = sanitized

    updates["manually_corrected"] = True

    with get_db_connection(_db_path_from_request(request)) as conn:
        updated = update_ticket_with_audit(conn, ticket_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    return {"ticket": updated.model_dump()}
