# Code Walkthrough

This document explains every active module in the **Secure AI Ticket Triage Assistant** codebase (`backend/` Python FastAPI runtime and `src/` React SPA), detailing key functions, algorithms, inputs, outputs, and design rationale.

---

## 1. Active Entry, Dev/Prod Runners & Configuration

### `backend/app/config.py`
- **Purpose**: Centralizes typed runtime environment configuration via Pydantic v2 `BaseSettings` (`SettingsConfigDict(env_file=".env", extra="ignore")`) and security size constants (`LIMITS`).
- **Key Constants & Helpers**:
  - `LIMITS`: `MAX_TICKET_ID_LENGTH=64`, `MAX_SUBJECT_LENGTH=200`, `MAX_BODY_LENGTH=2000`, `MAX_REPLY_LENGTH=1500`, `MAX_REVIEW_REASON_LENGTH=300`, `MAX_CSV_BYTES=5 MB`, `MAX_BATCH_SIZE=100`, `MAX_JSON_BODY_BYTES=6 MB`.
  - `Settings`: Holds `port`, `database_path` (`./data/tickets.db`), `auth_mode` (`local-dev` or `authenticated`), `admin_passcode`, `data_retention_days` (`90`), `allowed_origins`, `gemini_model` (`gemini-4-hydrogen`).
  - `has_gemini_api_key()`: Returns `True` only when `GEMINI_API_KEY` is present and not the `.env.example` placeholder `MY_GEMINI_API_KEY`.
  - `is_auth_enforced()`: Enforces Bearer authentication only when `AUTH_MODE == "authenticated"` and `ADMIN_PASSCODE` is non-empty.

### `backend/app/main.py`
- **Purpose**: FastAPI application factory (`create_app()`) supporting dependency injection (`db_path`, `analyzer`, `auth_override`, `disable_rate_limit`) for both production serving and isolated `pytest` HTTP integration tests.
- **Key Components**:
  - `SecurityHeadersAndSizeLimitMiddleware`: Rejects JSON bodies exceeding `6 MB` with HTTP `413` and attaches `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
  - `CORSMiddleware`: Restricts origins to `settings.parsed_allowed_origins()` (never wildcard `*`).
  - Unified exception handlers (`HTTPException`, `RequestValidationError`, unhandled `Exception`): Return consistent `{"error": ..., "details": ...}` JSON shapes (`400` on malformed JSON or Pydantic request validation errors, never leaking stack traces).
  - SPA production fallback: Mounts `dist/assets` and `dist/src/assets` when present and serves `dist/index.html` for non-`/api/*` routes.

### `scripts/dev_fastapi.mjs`, `scripts/start_fastapi.mjs`, `scripts/test_fastapi.mjs`, `vite.config.ts`
- `scripts/dev_fastapi.mjs`: Launches `uvicorn app.main:app` on `127.0.0.1:${FASTAPI_PORT:-8001}`, polls `/api/health` until `"backend": "fastapi"` returns `200`, then starts Vite on port `3000` (`vite.config.ts` proxies `/api/*` -> `http://127.0.0.1:8001`). Propagates `SIGINT`/`SIGTERM` cleanly to both child processes.
- `scripts/start_fastapi.mjs`: Runs FastAPI directly on `0.0.0.0:${PORT:-3000}` serving both `/api/*` and compiled `dist/`.
- `scripts/test_fastapi.mjs`: Runs `pytest -v backend/tests` using `backend/.venv/bin/python3` when present (or global `python3`).

---

## 2. Pydantic v2 Schemas & Domain Invariants (`backend/app/schemas.py`)

- **Enums & Types**: `Category`, `Priority` (`P1`–`P4`), `Sentiment`, `Team`.
- **Deterministic Team Routing (`CATEGORY_TO_TEAM`)**:
  - `Billing -> Payments Team`
  - `Bug Report -> Technical Support`
  - `Account -> Account Support`
  - `Other -> General Support`
- **`TicketInput` (`ConfigDict(extra="forbid")`)**:
  - Validates `ticket_id` (`^[a-zA-Z0-9_-]{1,64}$`, optional), `subject` (1–200 chars after normalization), and `body` (1–2000 chars). Rejects unexpected fields.
- **`ModelTriageOutput` (`ConfigDict(extra="forbid")`)**:
  - Validates every Gemini JSON response strictly, enforcing exact enums, non-empty `reply` (`<= 1500` chars), `requires_review: bool`, `review_reason`, and a `@model_validator(mode="after")` rejecting mismatched `team != CATEGORY_TO_TEAM[category]`.
- **`TicketUpdate` (`ConfigDict(extra="forbid")`)**:
  - Partial update schema for `PATCH /api/tickets/{ticket_id}` validating optional `category`, `priority`, `sentiment`, `team`, `reply`, `requires_review`, `review_reason`.

---

## 3. Security Guardrails (`backend/app/services/security_service.py`)

- **`sanitize_plain_text(value: str) -> str`**:
  - Applies `unicodedata.normalize("NFKC", value)`, removes invisible zero-width and bidirectional override characters (`\u200B-\u200F`, `\u202A-\u202E`, `\u2060-\u206F`, `\uFEFF`), strips ASCII control characters while preserving newlines/tabs, and trims whitespace.
- **`detect_threats(subject: str, body: str) -> list[str]`**:
  - Evaluates 8 compiled patterns against normalized text (`prompt_override`, `system_prompt_exfiltration`, `api_key_or_secret_exfiltration`, `priority_or_schema_tampering`, `sql_injection_pattern`, `xss_or_html_payload`, `code_or_shell_execution`, `cross_customer_data_access`).
  - Returns telemetry flags used to set `requires_review = True` while still allowing genuine support issues inside flagged tickets to be triaged safely.
- **`inspect_output_safety_detailed(text: str)`**:
  - Scans AI-generated replies, `review_reason`, and human `PATCH` reply edits for Google API key prefixes (`AIza...`), `sk-...` tokens, `GEMINI_API_KEY`, `process.env.*`, active key strings, internal delimiter tags (`<untrusted_customer_ticket_data>`), and `<script>` / `<iframe>` / `javascript:` / `onerror=` payloads.
- **`compute_content_hash(subject, body)`**:
  - Computes lowercase SHA-256 digest of `subject + "\n::\n" + body` for duplicate and concurrent-flight deduplication.
- **`escape_csv_cell(value)`**:
  - Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) with a leading `'` and escapes embedded quotes per RFC 4180.

---

## 4. Strict CSV Validation (`backend/app/validators/ticket_validator.py`)

- **`parse_and_validate_csv(csv_text, column_mapping=None)`**:
  - Rejects empty inputs, payloads > `5 MB`, empty/duplicate header columns, ragged rows (`len(row) != len(headers)` via `csv.reader(..., strict=True)`), missing `subject`/`body` columns, and batches > `100` rows.
  - Isolates per-row `TicketInput` Pydantic errors into `row_errors` so valid rows still proceed cleanly.

---

## 5. Gemini Integration & Corrective Repair Loop (`backend/app/services/gemini_service.py`)

- **`IMMUTABLE_SYSTEM_INSTRUCTION`**: Defines strict JSON rules, security boundaries, category/priority/sentiment rubric (explicitly decoupling priority from sentiment), deterministic team mapping, and plain-text reply guidelines.
- **`generate_with_backoff(client, model, contents, sleep_fn)`**:
  - Calls `client.models.generate_content` (`gemini-4-hydrogen`, `response_mime_type="application/json"`, `response_schema=ModelTriageOutput`, `ThinkingLevel.LOW`, zero attached tools).
  - Retries **only transient** `429` RPM/TPM and `503`/`500`/network errors up to 3 times with exponential backoff and `Retry-After` / `RetryInfo` support. Immediately aborts on `403` auth errors or `PerDay` daily quota exhaustion without wasting retries.
- **`analyze_ticket_with_gemini(ticket, client=None, sleep_fn=time.sleep)`**:
  - Wraps sanitized ticket JSON inside `<untrusted_customer_ticket_data>...</untrusted_customer_ticket_data>`.
  - **Repair Loop (`attempt = 0 .. MAX_REPAIR_RETRIES`, `MAX_REPAIR_RETRIES = 3`)**: Executes **1 initial attempt + up to 3 corrective repair retries** (4 attempts total) when Gemini emits empty text, malformed JSON, Pydantic `ValidationError`, or unsafe output. Each retry injects the exact validation failure into a corrective user-prompt header while keeping `IMMUTABLE_SYSTEM_INSTRUCTION` untouched.
  - **Zero Fabrication Guarantee**: If all 4 attempts fail validation, raises `GeminiValidationError` (mapped to HTTP `502`)—never fabricating a fallback classification.

---

## 6. Orchestration, Auth, Rate Limiting & SQLite Persistence

- **`backend/app/services/classification_service.py`**:
  - `triage_single_ticket`: Normalizes input, deduplicates against `ticket_id`, `content_hash`, and thread-safe `_IN_FLIGHT_BY_HASH`, invokes `analyze_ticket_with_gemini`, and inserts into SQLite.
  - `triage_csv_batch`: Paces calls (`0.35s` interval), reuses local DB cache, emits NDJSON progress events, isolates per-row failures, and halts remaining AI calls if daily quota or credentials fail.
- **`backend/app/database.py` & `backend/app/models.py`**:
  - Manages `tickets`, `app_settings`, `test_runs`, and `ticket_audit_log` with `WAL` mode, foreign keys (`ON DELETE CASCADE`), dynamic parameterized `WHERE` queries, `get_dashboard_stats` aggregations, and transactional `update_ticket_with_audit`.
- **`backend/app/auth.py` & `backend/app/rate_limit.py`**:
  - Provides length-invariant HMAC passcode verification (`hmac.compare_digest`), 8-hour in-memory HMAC-SHA256 Bearer tokens, failed-login lockouts (`429` after 10 attempts / 5 min), and sliding-window rate limiters (`general_limiter` 120/min, `ai_limiter` 30/min).
- **`backend/app/routes/*.py`**:
  - `dashboard.py` (`/api/health`, `/api/dashboard`), `auth.py` (`/api/auth/*`), `tickets.py` (`/api/triage*`, `/api/tickets*`), `datasets.py` (`/api/datasets/*`), `security_eval.py` (`/api/security/*`, `/api/evaluation/*`), `settings.py` (`/api/settings*`).

---

## 7. Frontend Architecture (`src/`)

- **`src/App.tsx`**: Workspace shell with navigation across 6 views (`Overview`, `Triage`, `Ticket History`, `Analytics`, `Security & Testing`, `Settings`), conditional operator login gate, and shared `TicketDetailModal`.
- **`src/services/api.ts`**: Typed `fetch` wrapper holding Bearer token in JS memory only (`authTokenMemory`), NDJSON stream reader (`triageBatchStream`), and authenticated Blob CSV downloads (`downloadCsvAuthenticated`).
- **`src/pages/*` & `src/components/*`**: `OverviewPage`, `TriagePage`, `HistoryPage` (paginated 25 rows/page), `AnalyticsPage` (6 live Chart.js charts), `SecurityTestingPage` (12 adversarial probes + 20 evaluation tickets), `SettingsPage`, `TicketResultCard`, and `TicketDetailModal` (with Human Correction Audit Log).

---

## 8. Inactive Legacy Rollback Files (`server.ts`, `server/`, `tests/`)

Preserved untouched on disk solely as an emergency rollback target (`npm run dev:express-rollback`). Not started in default development or production workflows.
