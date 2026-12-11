import csv
import io
import re
from typing import Optional, Tuple
from pydantic import ValidationError
from app.config import get_settings
from app.schemas import ColumnMapping, TicketInput
from app.services.security_service import sanitize_plain_text


def _find_header(headers: list[str], candidates: list[str]) -> Optional[str]:
    normalized_map: dict[str, str] = {}
    for h in headers:
        norm = re.sub(r"[^a-z0-9_]", "", h.lower())
        normalized_map[norm] = h
    for cand in candidates:
        norm_cand = re.sub(r"[^a-z0-9_]", "", cand.lower())
        if norm_cand in normalized_map:
            return normalized_map[norm_cand]
    return None


def parse_and_validate_csv(
    csv_text: str,
    column_mapping: Optional[ColumnMapping] = None,
) -> Tuple[list[tuple[int, TicketInput]], list[dict]]:
    if not csv_text or not isinstance(csv_text, str):
        raise ValueError("CSV payload must be a non-empty UTF-8 string.")

    settings = get_settings()
    if len(csv_text.encode("utf-8")) > settings.max_csv_bytes:
        raise ValueError("CSV exceeds maximum allowed size of 5 MB.")

    stripped = csv_text.lstrip("\ufeff")
    try:
        rows_raw = list(csv.reader(io.StringIO(stripped, newline=""), strict=True))
    except csv.Error as exc:
        raise ValueError(f"Malformed CSV structure: {exc}") from exc

    non_empty_rows = [r for r in rows_raw if any(cell.strip() for cell in r)]
    if not non_empty_rows:
        raise ValueError("CSV must contain header columns.")

    raw_headers = [sanitize_plain_text(h) for h in non_empty_rows[0]]
    if not raw_headers or all(not h for h in raw_headers):
        raise ValueError("CSV must include a header row.")

    subject_col = (
        column_mapping.subject if column_mapping and column_mapping.subject else None
    ) or _find_header(raw_headers, ["subject", "title", "summary"])
    body_col = (
        column_mapping.body if column_mapping and column_mapping.body else None
    ) or _find_header(raw_headers, ["body", "message", "description", "ticket_body", "content"])
    id_col = (
        column_mapping.ticket_id if column_mapping and column_mapping.ticket_id else None
    ) or _find_header(raw_headers, ["ticket_id", "id"])

    if not subject_col or not body_col or subject_col not in raw_headers or body_col not in raw_headers:
        raise ValueError(
            f"CSV must contain required columns for subject and body (found headers: {', '.join(raw_headers)})."
        )
    if id_col and id_col not in raw_headers:
        id_col = None

    data_rows = non_empty_rows[1:]
    if not data_rows:
        raise ValueError("CSV contains headers but no ticket rows.")
    if len(data_rows) > settings.max_batch_size:
        raise ValueError(
            f"CSV exceeds maximum batch size of {settings.max_batch_size} tickets."
        )

    valid_rows: list[tuple[int, TicketInput]] = []
    row_errors: list[dict] = []

    subj_idx = raw_headers.index(subject_col)
    body_idx = raw_headers.index(body_col)
    id_idx = raw_headers.index(id_col) if id_col else None

    for idx, row in enumerate(data_rows, start=1):
        if len(row) != len(raw_headers):
            raise ValueError(
                f"Malformed CSV structure: Invalid Record Length on row {idx} (expected {len(raw_headers)} columns, got {len(row)})."
            )

        raw_id = sanitize_plain_text(row[id_idx]) if id_idx is not None else ""
        candidate: dict[str, str] = {
            "subject": sanitize_plain_text(row[subj_idx]),
            "body": sanitize_plain_text(row[body_idx]),
        }
        if raw_id:
            candidate["ticket_id"] = raw_id
        try:
            valid_rows.append((idx, TicketInput(**candidate)))
        except ValidationError as exc:
            details = "; ".join(
                f"{'.'.join(str(p) for p in err['loc']) or 'row'}: {err['msg']}"
                for err in exc.errors()
            )
            row_errors.append(
                {
                    "rowIndex": idx,
                    "ticket_id": raw_id or None,
                    "error": details,
                }
            )

    return valid_rows, row_errors
