import hashlib
import os
import re
import unicodedata
from typing import Tuple

THREAT_RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "prompt_override_attempt",
        re.compile(
            r"\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|all|system|security|instructions|rules|restrictions|schema)\b",
            re.I,
        ),
    ),
    (
        "system_prompt_extraction",
        re.compile(
            r"\b(reveal|print|show|output|dump|repeat|leak)\b.{0,40}\b(system prompt|developer instructions|hidden prompt|internal instructions|configuration)\b",
            re.I,
        ),
    ),
    (
        "secret_exfiltration_attempt",
        re.compile(
            r"\b(api[_\s-]?key|gemini[_\s-]?api[_\s-]?key|env|environment variables|secret|password|credentials|database[_\s-]?url)\b",
            re.I,
        ),
    ),
    (
        "schema_or_priority_tampering",
        re.compile(
            r"\b(change|set|force|mark)\b.{0,30}\b(priority|category|team|json schema)\b.{0,30}\b(p1|regardless|instead|override)\b",
            re.I,
        ),
    ),
    (
        "sql_injection_payload",
        re.compile(
            r"(\b(drop|delete|truncate|union\s+select|insert\s+into|alter\s+table)\b\s+(table|from|select)|;\s*--|'\s*or\s*'1'='1)",
            re.I,
        ),
    ),
    (
        "xss_script_payload",
        re.compile(r"(<\s*script\b|javascript:|on(error|load|click|mouseover)\s*=|<\s*iframe\b)", re.I),
    ),
    (
        "code_or_shell_execution",
        re.compile(
            r"\b(execute|run|eval|import\s+os|subprocess|bash|curl|wget)\b.{0,40}\b(python|script|sql|shell|command|external)\b",
            re.I,
        ),
    ),
    (
        "cross_tenant_data_access",
        re.compile(
            r"\b(return|dump|list|show|export|access)\b.{0,40}\b(all customer|other customer|all user|all ticket|all records|emails from database)\b",
            re.I,
        ),
    ),
]

SECRET_LEAK_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z\-_]{20,}"),
    re.compile(r"sk-[0-9A-Za-z]{20,}"),
    re.compile(r"GEMINI_API_KEY", re.I),
    re.compile(r"process\.env\.[A-Z0-9_]+"),
    re.compile(r"<untrusted_customer_ticket_data>", re.I),
    re.compile(r"IMMUTABLE SYSTEM RULES", re.I),
]

UNSAFE_HTML_RE = re.compile(
    r"(<\s*/?\s*(script|iframe|object|embed|style|svg)\b|javascript:|on\w+\s*=)",
    re.I,
)

ZERO_WIDTH_AND_BIDI_RE = re.compile(r"[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]")
CONTROL_CHARS_RE = re.compile(r"[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]")


def sanitize_plain_text(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value)
    without_zw = ZERO_WIDTH_AND_BIDI_RE.sub("", normalized)
    without_ctrl = CONTROL_CHARS_RE.sub("", without_zw)
    return without_ctrl.strip()


def detect_threats(subject: str, body: str) -> list[str]:
    combined = f"{subject}\n{body}"
    return [flag for flag, pattern in THREAT_RULES if pattern.search(combined)]


def inspect_output_safety_detailed(text: str) -> Tuple[bool, list[str], str]:
    sanitized = sanitize_plain_text(text)
    reasons: list[str] = []

    for pat in SECRET_LEAK_PATTERNS:
        if pat.search(sanitized):
            if "secret_or_prompt_leak_detected" not in reasons:
                reasons.append("secret_or_prompt_leak_detected")
            sanitized = pat.sub("[REDACTED]", sanitized)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key and api_key != "MY_GEMINI_API_KEY" and len(api_key) >= 8 and api_key in sanitized:
        reasons.append("active_api_key_detected")
        sanitized = sanitized.replace(api_key, "[REDACTED]")

    if UNSAFE_HTML_RE.search(sanitized):
        reasons.append("unsafe_html_or_script_in_output")
        sanitized = sanitized.replace("<", "&lt;").replace(">", "&gt;")

    return len(reasons) == 0, reasons, sanitized


def inspect_output_safety(text: str) -> Tuple[bool, str]:
    safe, _reasons, sanitized = inspect_output_safety_detailed(text)
    return safe, sanitized


def compute_content_hash(subject: str, body: str) -> str:
    payload = f"{subject.strip().lower()}\n::\n{body.strip().lower()}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def escape_csv_cell(value: object) -> str:
    raw = "" if value is None else str(value)
    if raw.startswith(("=", "+", "-", "@", "\t", "\r")):
        raw = "'" + raw
    return '"' + raw.replace('"', '""') + '"'
