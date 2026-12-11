# Secure AI Ticket Triage Assistant

An AI-powered customer support ticket triage system built as a decision-support workbench. It classifies incoming tickets, identifies urgency independently of sentiment, routes tickets to the appropriate support team, drafts plain-text replies awaiting human approval, persists records in SQLite, and enforces defense-in-depth protections against prompt injection and untrusted payloads.

> **Important Scope Principle**: This application is strictly a decision-support tool. It never executes refunds, alters customer accounts, sends emails automatically, or runs model-generated code or SQL.

---

## Architecture Overview

1. **Active Backend — Python FastAPI + Pydantic v2 + SQLite (`backend/`)**:
   - Serves all `/api/*` REST endpoints (`uvicorn app.main:app`) and serves the built React SPA (`dist/`) directly in production.
   - Uses Python `sqlite3` (WAL mode, parameterized `?` queries), Pydantic v2 strict validation (`extra="forbid"` + deterministic `CATEGORY_TO_TEAM` invariant), Google GenAI Python SDK (`google-genai==2.8.0`, `gemini-4-hydrogen`), strict `csv.reader(..., strict=True)`, sliding-window rate limiters, and `pytest` + `httpx` automated tests.
   - Implements **1 initial Gemini response attempt + a maximum of 3 corrective repair retries** (`MAX_REPAIR_RETRIES = 3`) on malformed JSON, Pydantic schema failures, or unsafe outputs—completely separate from transient API rate-limit/`503` backoff—and raises HTTP `502` without fabricating a fallback classification if all retries fail.
2. **Frontend — React 19 + TypeScript + Tailwind CSS v4 + Chart.js (`src/`)**:
   - Runs via Vite on port `3000` in development (`vite.config.ts` proxies `/api/*` to FastAPI on `127.0.0.1:8001`).
   - Built into `dist/` via `npm run build` and served directly by FastAPI in production.
3. **Rollback Reference (Inactive)**:
   - Legacy Node/Express files (`server.ts`, `server/`, `tests/*.test.ts`) are retained strictly on disk as an inactive rollback option (`npm run dev:express-rollback`).

---

## Quick Start

### 1. Python Backend Environment

A working virtual environment is bootstrapped in `backend/.venv` (for fresh hosts with `pip`):

```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
```

### 2. Node Frontend Dependencies & Environment Configuration

```bash
npm install
```

Copy `.env.example` to `.env` (or configure secrets in your hosting environment):
- `GEMINI_API_KEY`: Server-side Gemini API key (never exposed to the browser)
- `DATABASE_PATH`: SQLite file path (default `./data/tickets.db`)
- `AUTH_MODE`: `local-dev` (development only) or `authenticated` (production)
- `ADMIN_PASSCODE`: Required when `AUTH_MODE=authenticated`
- `DATA_RETENTION_DAYS`: Default `90`
- `ALLOWED_ORIGINS`: Comma-separated allowed CORS origins
- `FASTAPI_PORT`: Internal FastAPI port in dev mode (default `8001`, avoiding platform control-plane port `8000`)

### 3. Run in Development

```bash
npm run dev
```

`scripts/dev_fastapi.mjs` starts FastAPI (`127.0.0.1:8001`), waits for `/api/health` readiness, and launches Vite on port `3000` proxying `/api/*` to FastAPI.

### 4. Run Automated Tests, Type Checks & Build

```bash
npm test          # Runs pytest -v backend/tests (15 tests)
npm run lint      # Runs tsc --noEmit
npm run build     # Builds frontend bundle into dist/
```

### 5. Run in Production (or Docker)

```bash
npm run build
npm start         # Runs FastAPI uvicorn serving /api/* and dist/ on $PORT (default 3000)
```

Docker multi-stage build:

```bash
docker build -t secure-ticket-triage .
docker run -p 3000:3000 -e GEMINI_API_KEY=... -e AUTH_MODE=authenticated -e ADMIN_PASSCODE=... secure-ticket-triage
```

---

## REST API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Application, backend (`"fastapi"`), and SQLite health status |
| `POST` | `/api/auth/login` / `/api/auth/logout` | Operator Bearer token login/logout when `AUTH_MODE=authenticated` |
| `POST` | `/api/triage` | Validate, classify via Gemini + Pydantic + repair loop, and persist one ticket |
| `POST` | `/api/triage/batch` | Validate and process up to 100 CSV tickets with per-row error isolation |
| `POST` | `/api/triage/batch/stream` | NDJSON streaming batch triage (`start`, `item`, `complete`, `error`) |
| `GET` | `/api/tickets` | Query persisted tickets with search, filters, date range, and pagination |
| `GET` | `/api/tickets/export` | Export filtered tickets as CSV with spreadsheet formula-injection protection |
| `GET` | `/api/tickets/{ticket_id}` | Retrieve a single ticket record |
| `GET` | `/api/tickets/{ticket_id}/audit` | Retrieve immutable human correction audit trail |
| `PATCH` | `/api/tickets/{ticket_id}` | Save human corrections atomically (`manually_corrected = true`) |
| `GET` | `/api/dashboard` | Live SQLite analytics aggregations and trends |
| `GET` | `/api/datasets/sample` | 40 realistic sample tickets (`?format=csv` downloads CSV) |
| `GET` | `/api/datasets/evaluation` | 20 manually labeled ground-truth evaluation tickets |
| `POST` | `/api/security/run` | Execute the 12-probe adversarial security suite (`deterministic` or `live`) |
| `POST` | `/api/evaluation/run` | Measure classification accuracy against ground-truth labels |
| `GET` / `PATCH` | `/api/settings` | View or update configurable retention policy |
| `POST` | `/api/settings/purge` | Purge tickets older than the retention window |

---

## Security & Prompt-Injection Defense Architecture

1. **Instruction Separation & Immutability**: Trusted rules live in Gemini's `system_instruction`; customer subject/body text is serialized as JSON inside `<untrusted_customer_ticket_data>` delimiters.
2. **Zero Model Tools**: The classification model has no shell, filesystem, SQL, email, refund, or browsing tools.
3. **Independent Input & Output Validation**: Requests are bounded (`subject <= 200`, `body <= 2000`, `CSV <= 5 MB`, `batch <= 100`). Model JSON responses are strictly validated with Pydantic v2 (`extra="forbid"`), plus deterministic team-routing enforcement (`Category -> Team`).
4. **Corrective Repair Loop (Max 3 Retries, Zero Fabrication)**: Malformed JSON, Pydantic validation failures, or unsafe output replies trigger up to 3 corrective repair retries using immutable system rules. Exhausting retries raises HTTP `502` and saves nothing—never returning a fabricated classification.
5. **Separated Transient API Backoff**: `429` / `503` backoff (`max 3 retries`, `Retry-After`-aware, fast fail on `403` and daily quota exhaustion) is isolated from schema-repair retries.
6. **Output Safety & XSS Protection**: Replies are scanned for secret patterns and unsafe HTML tags (`inspect_output_safety_detailed`) and rendered strictly as plain text in React.
7. **SQLite & CSV Safety**: All database queries use parameterized `?` placeholders. CSV exports prefix dangerous leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'`.

---

## Project Documentation

- [`ENGINEERING_DECISIONS.md`](./ENGINEERING_DECISIONS.md) — Technology choices, alternatives, limitations, and migration decisions
- [`CODE_WALKTHROUGH.md`](./CODE_WALKTHROUGH.md) — Module-by-module Python FastAPI & React code explanation
- [`SECURITY.md`](./SECURITY.md) — Threat model, prompt-injection defense, and security controls
- [`EVALUATION_REPORT.md`](./EVALUATION_REPORT.md) — Executed test, security, and verification results
- [`PROJECT_DEFENSE_GUIDE.md`](./PROJECT_DEFENSE_GUIDE.md) — Clear walkthrough and Q&A defense guide
