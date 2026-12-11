# Engineering Decisions & Architecture Justification

## 1. Active Backend Migration: Express Reference -> Python FastAPI

### Context
The assignment specification explicitly mandates:
1. A **Python FastAPI** backend endpoint for ticket triage.
2. Strict JSON output from Gemini (`gemini-4-hydrogen`).
3. **Pydantic** validation of Gemini responses.
4. Corrective retry handling when Gemini returns malformed or invalid output.

During initial container bring-up, `python3` (`3.11.2`) lacked `pip` and `ensurepip`, so Node/Express (`server.ts`) served temporarily while `backend/` existed alongside it. To satisfy every mandatory assignment requirement cleanly without dual active backends:
1. Bootstrapped an isolated Python 3.11 virtual environment (`backend/.venv` via `--without-pip` + `get-pip.py`) and installed FastAPI `0.115.6`, Uvicorn `0.34.0`, Pydantic `2.10.4`, `google-genai==2.8.0`, `pytest==8.3.4`, and `httpx==0.28.1`.
2. Migrated active API serving (`npm run dev`, `npm start`, `npm test`) to **Python FastAPI** (`backend/app/main.py`) while preserving legacy Node/Express files (`server.ts`, `server/`, `tests/*.test.ts`) untouched on disk strictly as an inactive rollback reference (`npm run dev:express-rollback`).
3. Verified full read/write compatibility with the existing SQLite database (`./data/tickets.db`) before switching Vite's `/api` proxy (`vite.config.ts`) to FastAPI (`127.0.0.1:8001`, avoiding collision with platform `control-plane-api` listening on `:8000`).

### Alternatives Considered & Limitations
- **Option A — Browser-only React calling Gemini directly**: Rejected immediately because it exposes `GEMINI_API_KEY` in client bundles and allows bypassing input limits, SQLite persistence, and rate limiting.
- **Option B — Dual competing backends**: Rejected because two live servers on different ports/implementations risk schema drift and conflicting database writes. Only FastAPI runs in normal `dev`/`start` execution.
- **Limitation**: Express files remain on disk solely for emergency rollback; future feature additions only target `backend/` and `src/`.

---

## 2. Technology Choices, Alternatives, and Trade-Offs

### Frontend: React 19 + TypeScript + Tailwind CSS v4 + Vite
- **Why chosen**: React's declarative virtual DOM escapes text bindings (`{ticket.reply}`), protecting support agents from stored XSS in untrusted ticket text. TypeScript catches contract mismatches between `/api/*` payloads and UI state at compile time.
- **Alternatives**: Vanilla JS (harder to maintain complex streaming batch progress, filters, and audit modals cleanly), Next.js (unnecessary SSR complexity for an internal SPA workbench).
- **Limitations**: Larger initial bundle than plain templates, mitigated via Vite production bundling (`dist/`).

### Backend Framework: Python FastAPI + Uvicorn
- **Why chosen**: Native Pydantic v2 request/response validation, clean dependency injection (`Depends` for auth and rate limiters), explicit exception handlers preserving unified `{"error": ...}` payloads, and production static SPA fallback serving `dist/` alongside `/api/*`.
- **Alternatives**: Flask (requires manual marshmallow/pydantic wiring and lacks native OpenAPI validation), Django (overweight ORM and boilerplate for a focused triage service).
- **Limitations**: Synchronous `sqlite3` writes run under single-writer WAL serialization (well suited for single-node workbench traffic).

### AI Integration: Google Gemini (`gemini-4-hydrogen`) via `google-genai`
- **Why chosen**:
  - Dedicated `system_instruction` separation from untrusted ticket JSON inside `<untrusted_customer_ticket_data>` delimiters.
  - Native structured output support (`response_mime_type="application/json"`, `response_schema=ModelTriageOutput`) and low-latency reasoning (`ThinkingLevel.LOW`).
- **Alternatives**: Local encoder-only BERT classifiers (cannot generate customized plain-text draft replies without a separate generator), heavier models (higher latency and token cost).
- **Separated Two-Layer Retry Architecture (`backend/app/services/gemini_service.py`)**:
  1. **Transient API Backoff (`generate_with_backoff`)**: Retries temporary HTTP `429` (RPM/TPM) and `503` errors up to 3 times with exponential backoff, jitter, and `Retry-After` / `RetryInfo` compliance; fails fast without wasting quota on `403` auth errors or exhausted daily quota (`PerDay`).
  2. **Malformed / Invalid Output Repair (`analyze_ticket_with_gemini`)**: Performs **1 initial attempt + up to 3 corrective repair retries** (`MAX_REPAIR_RETRIES = 3`, max 4 validation attempts total) using a strict corrective prompt whenever Gemini returns empty text, invalid JSON, Pydantic schema violations, or unsafe output (secret leaks / HTML tags). If all retries fail, raises `GeminiValidationError` (HTTP `502`) and **never** returns or persists a fabricated fallback classification.

### Schema Validation: Pydantic v2 (`extra="forbid"`)
- **Why chosen**: Never trusting raw LLM output is critical against prompt injection. `ModelTriageOutput` rejects unexpected fields (`ConfigDict(extra="forbid")`), validates exact enums (`Billing | Bug Report | Account | Other`, `P1..P4`, `Positive | Neutral | Frustrated`), enforces string bounds, and verifies `CATEGORY_TO_TEAM[category] == team` via `@model_validator(mode="after")`.
- **Alternatives**: Ad-hoc dictionary `.get()` checks (prone to silent key coercion or unhandled `KeyError`s).

### Database: SQLite (`sqlite3`)
- **Why chosen**: Zero-configuration disk persistence (`./data/tickets.db`) with `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, parameterized `?` statements preventing SQL injection, and atomic transactions for `ticket_audit_log` updates.
- **Alternatives**: PostgreSQL / Cloud SQL (ideal for multi-instance horizontal scaling, overkill for single-node triage deployment), browser `localStorage` (not shared across agents and unprotected server-side).
- **Limitations**: Multi-replica horizontal scaling would require migrating `database.py`/`models.py` to PostgreSQL.

### Visualization: Chart.js (`chart.js` + `react-chartjs-2`)
- **Why chosen**: Explicit specification requirement; renders responsive Canvas bar, doughnut, and line charts from SQLite `/api/dashboard` aggregations without external CDN dependencies.
- **Alternatives**: Recharts (SVG DOM overhead), D3.js (excessive low-level boilerplate).

---

## 3. Core Engineering Enhancements Integrated in FastAPI

1. **Unicode NFKC & Zero-Width Evasion Normalization (`backend/app/services/security_service.py`)**:
   - Applies `unicodedata.normalize("NFKC", ...)` and strips zero-width/bidi-override characters (`\u200B-\u200F`, `\u202A-\u202E`, `\u2060-\u206F`, `\uFEFF`) before threat detection and Gemini prompt serialization, plus output safety scanning on manual reply edits.
2. **Transactional Human-Correction Audit Log (`backend/app/models.py`, `backend/app/routes/tickets.py`)**:
   - Records every human modification (`old_value` -> `new_value`) inside `ticket_audit_log` (`FOREIGN KEY ... ON DELETE CASCADE`) within the same SQLite transaction updating `tickets`.
3. **Paced Streaming CSV Batch Triage & Concurrency Deduplication (`backend/app/services/classification_service.py`)**:
   - Thread-safe `in_flight` content-hash deduplication coalesces identical concurrent requests to avoid duplicate Gemini quota spend, while CSV batches pace calls (`0.35s`), isolate per-row errors, abort cleanly on daily quota exhaustion, and emit NDJSON progress events (`/api/triage/batch/stream`).
4. **Authenticated CSV Exports & Paginated History (`src/services/api.ts`, `src/pages/HistoryPage.tsx`)**:
   - Uses authenticated `fetch` + Bearer Blob downloads instead of raw `<a>` links, and server-backed 25-row pagination.
5. **Strict Zero-Fabrication Verification (`backend/tests/test_gemini_retry.py`, `backend/tests/test_api_integration.py`)**:
   - Programmatically proves both `1 + max 3` corrective repair convergence and HTTP `502` failure without saving fake rows when malformed output persists across all 4 attempts.
