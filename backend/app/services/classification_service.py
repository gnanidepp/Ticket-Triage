import secrets
import sqlite3
import threading
import time
from typing import Any, Callable, Optional
from app.models import (
    find_by_content_hash,
    get_ticket_by_id,
    insert_ticket,
    utc_now_iso,
)
from app.schemas import CATEGORY_TO_TEAM, ColumnMapping, TicketInput, TicketRecord
from app.services.gemini_service import (
    GeminiConfigError,
    GeminiTriageOutcome,
    GeminiUpstreamError,
    analyze_ticket_with_gemini,
)
from app.services.security_service import compute_content_hash, sanitize_plain_text
from app.validators.ticket_validator import parse_and_validate_csv

AnalyzerFn = Callable[[TicketInput], GeminiTriageOutcome]

_IN_FLIGHT_LOCK = threading.Lock()
_IN_FLIGHT_BY_HASH: dict[str, "_InFlightCall"] = {}


class _InFlightCall:
    def __init__(self) -> None:
        self.event = threading.Event()
        self.result: Optional[tuple[TicketRecord, bool, bool]] = None
        self.error: Optional[BaseException] = None


def _generate_ticket_id() -> str:
    return f"TKT-{secrets.token_hex(4).upper()}"


def triage_single_ticket(
    conn: sqlite3.Connection,
    data: TicketInput,
    *,
    allow_duplicate: bool = False,
    analyzer: Optional[AnalyzerFn] = None,
) -> tuple[TicketRecord, bool, bool]:
    clean_subject = sanitize_plain_text(data.subject)
    clean_body = sanitize_plain_text(data.body)
    ticket_id = data.ticket_id.strip() if data.ticket_id and data.ticket_id.strip() else _generate_ticket_id()
    content_hash = compute_content_hash(clean_subject, clean_body)

    existing_by_id = get_ticket_by_id(conn, ticket_id)
    if existing_by_id:
        return existing_by_id, True, False

    flight: Optional[_InFlightCall] = None
    is_leader = False

    if not allow_duplicate:
        existing_by_hash = find_by_content_hash(conn, content_hash)
        if existing_by_hash:
            return existing_by_hash, True, False

        with _IN_FLIGHT_LOCK:
            existing_flight = _IN_FLIGHT_BY_HASH.get(content_hash)
            if existing_flight is not None:
                flight = existing_flight
            else:
                flight = _InFlightCall()
                _IN_FLIGHT_BY_HASH[content_hash] = flight
                is_leader = True

    if flight is not None and not is_leader:
        flight.event.wait()
        if flight.error is not None:
            raise flight.error
        assert flight.result is not None
        return flight.result[0], True, False

    run_analyzer = analyzer or analyze_ticket_with_gemini
    try:
        outcome = run_analyzer(
            TicketInput(ticket_id=ticket_id, subject=clean_subject, body=clean_body)
        )
        now = utc_now_iso()
        record = insert_ticket(
            conn,
            {
                "ticket_id": ticket_id,
                "subject": clean_subject,
                "body": clean_body,
                "category": outcome.result.category,
                "priority": outcome.result.priority,
                "sentiment": outcome.result.sentiment,
                "team": CATEGORY_TO_TEAM[outcome.result.category],
                "reply": outcome.result.reply,
                "requires_review": outcome.result.requires_review,
                "review_reason": outcome.result.review_reason,
                "manually_corrected": False,
                "security_flags": outcome.security_flags,
                "content_hash": content_hash,
                "created_at": now,
                "updated_at": now,
            },
        )
        conn.commit()
        res = (record, False, outcome.retried)
        if flight is not None and is_leader:
            flight.result = res
        return res
    except BaseException as exc:
        if flight is not None and is_leader:
            flight.error = exc
        raise
    finally:
        if flight is not None and is_leader:
            with _IN_FLIGHT_LOCK:
                _IN_FLIGHT_BY_HASH.pop(content_hash, None)
            flight.event.set()


def triage_csv_batch(
    conn: sqlite3.Connection,
    csv_text: str,
    *,
    column_mapping: Optional[ColumnMapping] = None,
    on_progress: Optional[Callable[[dict[str, Any]], None]] = None,
    analyzer: Optional[AnalyzerFn] = None,
    pace_seconds: float = 0.35,
) -> dict[str, Any]:
    valid_rows, row_errors = parse_and_validate_csv(csv_text, column_mapping)

    processed: list[TicketRecord] = []
    duplicates: list[TicketRecord] = []
    failures: list[dict[str, Any]] = list(row_errors)

    total_valid = len(valid_rows)
    if on_progress:
        on_progress({"type": "start", "completed": 0, "total": total_valid})

    non_retryable_abort_error: Optional[str] = None

    for idx, (row_index, ticket_input) in enumerate(valid_rows):
        clean_subject = sanitize_plain_text(ticket_input.subject)
        clean_body = sanitize_plain_text(ticket_input.body)
        content_hash = compute_content_hash(clean_subject, clean_body)

        cached = (
            get_ticket_by_id(conn, ticket_input.ticket_id.strip())
            if ticket_input.ticket_id
            else None
        ) or find_by_content_hash(conn, content_hash)

        if cached:
            duplicates.append(cached)
            if on_progress:
                on_progress(
                    {
                        "type": "item",
                        "completed": idx + 1,
                        "total": total_valid,
                        "ticket": cached.model_dump(),
                        "duplicate": True,
                    }
                )
            continue

        if non_retryable_abort_error:
            failure = {
                "rowIndex": row_index,
                "ticket_id": ticket_input.ticket_id,
                "error": non_retryable_abort_error,
            }
            failures.append(failure)
            if on_progress:
                on_progress(
                    {
                        "type": "item",
                        "completed": idx + 1,
                        "total": total_valid,
                        "failure": failure,
                    }
                )
            continue

        if processed and pace_seconds > 0:
            time.sleep(pace_seconds)

        try:
            record, is_dup, _retried = triage_single_ticket(
                conn, ticket_input, analyzer=analyzer
            )
            if is_dup:
                duplicates.append(record)
            else:
                processed.append(record)
            if on_progress:
                on_progress(
                    {
                        "type": "item",
                        "completed": idx + 1,
                        "total": total_valid,
                        "ticket": record.model_dump(),
                        "duplicate": is_dup,
                    }
                )
        except Exception as exc:
            error_message = str(exc) or "Failed to process ticket"
            if isinstance(exc, GeminiConfigError) or (
                isinstance(exc, GeminiUpstreamError) and not exc.retryable
            ):
                non_retryable_abort_error = error_message
            failure = {
                "rowIndex": row_index,
                "ticket_id": ticket_input.ticket_id,
                "error": error_message,
            }
            failures.append(failure)
            if on_progress:
                on_progress(
                    {
                        "type": "item",
                        "completed": idx + 1,
                        "total": total_valid,
                        "failure": failure,
                    }
                )

    return {
        "total_rows": len(valid_rows) + len(row_errors),
        "processed_count": len(processed),
        "duplicate_count": len(duplicates),
        "failed_count": len(failures),
        "processed": [t.model_dump() for t in processed],
        "duplicates": [t.model_dump() for t in duplicates],
        "failures": failures,
    }
