import json
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from app.config import get_settings
from app.schemas import TicketRecord


def row_to_ticket(row: sqlite3.Row) -> TicketRecord:
    flags: list[str] = []
    raw_flags = row["security_flags"]
    if raw_flags:
        try:
            parsed = json.loads(raw_flags)
            if isinstance(parsed, list):
                flags = [str(item) for item in parsed]
        except json.JSONDecodeError:
            flags = []

    return TicketRecord(
        ticket_id=row["ticket_id"],
        subject=row["subject"],
        body=row["body"],
        category=row["category"],
        priority=row["priority"],
        sentiment=row["sentiment"],
        team=row["team"],
        reply=row["reply"],
        requires_review=bool(row["requires_review"]),
        review_reason=row["review_reason"],
        manually_corrected=bool(row["manually_corrected"]),
        security_flags=flags,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def utc_now_iso() -> str:
    now = datetime.now(timezone.utc)
    return now.strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"


def get_ticket_by_id(conn: sqlite3.Connection, ticket_id: str) -> Optional[TicketRecord]:
    row = conn.execute("SELECT * FROM tickets WHERE ticket_id = ?", (ticket_id,)).fetchone()
    return row_to_ticket(row) if row else None


def find_by_content_hash(conn: sqlite3.Connection, content_hash: str) -> Optional[TicketRecord]:
    row = conn.execute(
        "SELECT * FROM tickets WHERE content_hash = ? ORDER BY created_at DESC LIMIT 1",
        (content_hash,),
    ).fetchone()
    return row_to_ticket(row) if row else None


def insert_ticket(conn: sqlite3.Connection, payload: dict[str, Any]) -> TicketRecord:
    now = utc_now_iso()
    created_at = payload.get("created_at") or now
    updated_at = payload.get("updated_at") or now
    conn.execute(
        """
        INSERT INTO tickets (
            ticket_id, subject, body, category, priority, sentiment, team, reply,
            requires_review, review_reason, manually_corrected, security_flags,
            content_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            payload["ticket_id"],
            payload["subject"],
            payload["body"],
            payload["category"],
            payload["priority"],
            payload["sentiment"],
            payload["team"],
            payload["reply"],
            1 if payload.get("requires_review") else 0,
            payload.get("review_reason"),
            1 if payload.get("manually_corrected") else 0,
            json.dumps(payload.get("security_flags", [])),
            payload.get("content_hash"),
            created_at,
            updated_at,
        ),
    )
    row = conn.execute("SELECT * FROM tickets WHERE ticket_id = ?", (payload["ticket_id"],)).fetchone()
    return row_to_ticket(row)


def update_ticket_with_audit(
    conn: sqlite3.Connection,
    ticket_id: str,
    updates: dict[str, Any],
) -> Optional[TicketRecord]:
    existing = get_ticket_by_id(conn, ticket_id)
    if not existing:
        return None

    updated_at = utc_now_iso()
    next_category = updates.get("category", existing.category)
    next_priority = updates.get("priority", existing.priority)
    next_sentiment = updates.get("sentiment", existing.sentiment)
    next_team = updates.get("team", existing.team)
    next_reply = updates.get("reply", existing.reply)
    next_requires_review = (
        updates["requires_review"] if "requires_review" in updates else existing.requires_review
    )
    next_review_reason = (
        updates["review_reason"] if "review_reason" in updates else existing.review_reason
    )
    next_manually_corrected = (
        updates["manually_corrected"] if "manually_corrected" in updates else True
    )

    conn.execute(
        """
        UPDATE tickets
        SET category = ?, priority = ?, sentiment = ?, team = ?, reply = ?,
            requires_review = ?, review_reason = ?, manually_corrected = ?, updated_at = ?
        WHERE ticket_id = ?
        """,
        (
            next_category,
            next_priority,
            next_sentiment,
            next_team,
            next_reply,
            1 if next_requires_review else 0,
            next_review_reason,
            1 if next_manually_corrected else 0,
            updated_at,
            ticket_id,
        ),
    )

    def _to_str(val: Any) -> str:
        if val is None:
            return ""
        if isinstance(val, bool):
            return "true" if val else "false"
        return str(val)

    tracked_pairs = [
        ("category", existing.category, next_category),
        ("priority", existing.priority, next_priority),
        ("sentiment", existing.sentiment, next_sentiment),
        ("team", existing.team, next_team),
        ("reply", existing.reply, next_reply),
        ("requires_review", existing.requires_review, next_requires_review),
        ("review_reason", existing.review_reason, next_review_reason),
    ]

    for field_name, old_val, new_val in tracked_pairs:
        a = _to_str(old_val)
        b = _to_str(new_val)
        if a != b:
            conn.execute(
                """
                INSERT INTO ticket_audit_log (ticket_id, field_name, old_value, new_value, changed_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (ticket_id, field_name, a, b, updated_at),
            )

    return get_ticket_by_id(conn, ticket_id)


def get_ticket_audit_log(conn: sqlite3.Connection, ticket_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, ticket_id, field_name, old_value, new_value, changed_at
        FROM ticket_audit_log
        WHERE ticket_id = ?
        ORDER BY id DESC
        """,
        (ticket_id,),
    ).fetchall()
    return [
        {
            "id": row["id"],
            "ticket_id": row["ticket_id"],
            "field_name": row["field_name"],
            "old_value": row["old_value"] or "",
            "new_value": row["new_value"] or "",
            "changed_at": row["changed_at"],
        }
        for row in rows
    ]


def build_where_clause(
    *,
    category: Optional[str] = None,
    priority: Optional[str] = None,
    sentiment: Optional[str] = None,
    team: Optional[str] = None,
    requires_review: Optional[str] = None,
    search: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []

    if category and category != "All":
        clauses.append("category = ?")
        params.append(category)
    if priority and priority != "All":
        clauses.append("priority = ?")
        params.append(priority)
    if sentiment and sentiment != "All":
        clauses.append("sentiment = ?")
        params.append(sentiment)
    if team and team != "All":
        clauses.append("team = ?")
        params.append(team)
    if requires_review in ("true", "1"):
        clauses.append("requires_review = 1")
    elif requires_review in ("false", "0"):
        clauses.append("requires_review = 0")
    if date_from:
        clauses.append("substr(created_at, 1, 10) >= ?")
        params.append(date_from)
    if date_to:
        clauses.append("substr(created_at, 1, 10) <= ?")
        params.append(date_to)
    if search and search.strip():
        q = f"%{search.strip()}%"
        clauses.append("(ticket_id LIKE ? OR subject LIKE ? OR body LIKE ?)")
        params.extend([q, q, q])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where_sql, params


def list_tickets(
    conn: sqlite3.Connection,
    *,
    category: Optional[str] = None,
    priority: Optional[str] = None,
    sentiment: Optional[str] = None,
    team: Optional[str] = None,
    requires_review: Optional[str] = None,
    search: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[TicketRecord], int]:
    where_sql, params = build_where_clause(
        category=category,
        priority=priority,
        sentiment=sentiment,
        team=team,
        requires_review=requires_review,
        search=search,
        date_from=date_from,
        date_to=date_to,
    )
    clamped_limit = min(max(limit, 1), 500)
    clamped_offset = max(offset, 0)

    total = conn.execute(f"SELECT COUNT(*) FROM tickets {where_sql}", params).fetchone()[0]
    rows = conn.execute(
        f"SELECT * FROM tickets {where_sql} ORDER BY created_at DESC LIMIT ? OFFSET ?",
        [*params, clamped_limit, clamped_offset],
    ).fetchall()
    return [row_to_ticket(r) for r in rows], int(total)


def get_dashboard_stats(
    conn: sqlite3.Connection,
    *,
    category: Optional[str] = None,
    priority: Optional[str] = None,
    sentiment: Optional[str] = None,
    team: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
) -> dict[str, Any]:
    where_sql, params = build_where_clause(
        category=category,
        priority=priority,
        sentiment=sentiment,
        team=team,
        date_from=date_from,
        date_to=date_to,
    )

    summary_row = conn.execute(
        f"""
        SELECT
            COUNT(*) AS total_tickets,
            SUM(CASE WHEN priority = 'P1' THEN 1 ELSE 0 END) AS critical_tickets,
            SUM(CASE WHEN priority = 'P2' THEN 1 ELSE 0 END) AS high_tickets,
            SUM(CASE WHEN requires_review = 1 THEN 1 ELSE 0 END) AS awaiting_review,
            SUM(CASE WHEN manually_corrected = 1 THEN 1 ELSE 0 END) AS manually_corrected
        FROM tickets {where_sql}
        """,
        params,
    ).fetchone()

    def _to_map(keys: list[str], rows: list[sqlite3.Row]) -> dict[str, int]:
        out = {k: 0 for k in keys}
        for r in rows:
            out[r["label"]] = int(r["count"])
        return out

    by_cat = conn.execute(
        f"SELECT category AS label, COUNT(*) AS count FROM tickets {where_sql} GROUP BY category",
        params,
    ).fetchall()
    by_pri = conn.execute(
        f"SELECT priority AS label, COUNT(*) AS count FROM tickets {where_sql} GROUP BY priority",
        params,
    ).fetchall()
    by_sen = conn.execute(
        f"SELECT sentiment AS label, COUNT(*) AS count FROM tickets {where_sql} GROUP BY sentiment",
        params,
    ).fetchall()
    by_team = conn.execute(
        f"SELECT team AS label, COUNT(*) AS count FROM tickets {where_sql} GROUP BY team",
        params,
    ).fetchall()

    trends = conn.execute(
        f"""
        SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS count
        FROM tickets {where_sql}
        GROUP BY substr(created_at, 1, 10)
        ORDER BY date ASC
        LIMIT 30
        """,
        params,
    ).fetchall()

    recent_rows = conn.execute(
        f"SELECT * FROM tickets {where_sql} ORDER BY created_at DESC LIMIT 8",
        params,
    ).fetchall()

    total = int(summary_row["total_tickets"] or 0)
    critical = int(summary_row["critical_tickets"] or 0)
    high = int(summary_row["high_tickets"] or 0)
    awaiting = int(summary_row["awaiting_review"] or 0)
    corrected = int(summary_row["manually_corrected"] or 0)

    return {
        "summary": {
            "total_tickets": total,
            "critical_tickets": critical,
            "high_tickets": high,
            "awaiting_review": awaiting,
            "manually_corrected": corrected,
            "auto_approved": max(0, total - awaiting),
        },
        "distributions": {
            "category": _to_map(["Billing", "Bug Report", "Account", "Other"], by_cat),
            "priority": _to_map(["P1", "P2", "P3", "P4"], by_pri),
            "sentiment": _to_map(["Positive", "Neutral", "Frustrated"], by_sen),
            "team": _to_map(
                ["Payments Team", "Technical Support", "Account Support", "General Support"],
                by_team,
            ),
            "review": {
                "Requires Review": awaiting,
                "Manually Corrected": corrected,
                "Auto-Triaged": max(0, total - awaiting - corrected),
            },
        },
        "trends": [{"date": r["date"], "count": int(r["count"])} for r in trends],
        "recent_tickets": [row_to_ticket(r) for r in recent_rows],
    }


def get_setting(conn: sqlite3.Connection, key: str) -> Optional[str]:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        """
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (key, value, utc_now_iso()),
    )


def purge_expired_tickets(conn: sqlite3.Connection) -> int:
    raw_days = get_setting(conn, "data_retention_days")
    days = int(raw_days) if raw_days else get_settings().data_retention_days
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    cur = conn.execute("DELETE FROM tickets WHERE created_at < ?", (cutoff,))
    return int(cur.rowcount)


def save_test_run(conn: sqlite3.Connection, run_type: str, summary: Any) -> None:
    conn.execute(
        "INSERT INTO test_runs (run_type, summary_json, created_at) VALUES (?, ?, ?)",
        (run_type, json.dumps(summary), utc_now_iso()),
    )


def get_latest_test_run(conn: sqlite3.Connection, run_type: str) -> Optional[dict[str, Any]]:
    row = conn.execute(
        "SELECT summary_json, created_at FROM test_runs WHERE run_type = ? ORDER BY id DESC LIMIT 1",
        (run_type,),
    ).fetchone()
    if not row:
        return None
    try:
        return {"summary": json.loads(row["summary_json"]), "created_at": row["created_at"]}
    except json.JSONDecodeError:
        return None
