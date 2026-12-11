# Evaluation & Test Report

All results below reflect **actual executed commands and observed outputs** from the migrated Python FastAPI + React codebase (as well as historical pre-migration live Gemini runs clearly labeled where free-tier daily quota currently applies). No results are fabricated.

---

## 1. Automated Build, Type Check, and Client Bundle Audit

| Check | Command | Outcome | Notes |
| :--- | :--- | :--- | :--- |
| TypeScript Lint | `npm run lint` (`tsc --noEmit`) | **PASS** (exit code 0) | 0 type or import errors across `src/`. |
| Production Frontend Build | `npm run build` (`vite build`) | **PASS** | Compiled `dist/index.html` and hashed `dist/assets/*` cleanly. |
| Client Bundle Secret Scan | Python regex scan of `src/` + `dist/` | **PASS** (0 leaks) | Verified zero API key values (`AIza...`, `GEMINI_API_KEY` value, `ADMIN_PASSCODE` value) in client source or built `dist/`. |
| FastAPI Production SPA Serving | `TestClient(create_app())` | **PASS** | Verified `200 OK` on `/`, `/assets/*`, SPA fallback `/tickets`, and `404` JSON on `/api/nonexistent`. |

---

## 2. Python FastAPI Automated Unit & HTTP Integration Tests (`npm test`)

Executed via `npm test` (`node scripts/test_fastapi.mjs` -> `backend/.venv/bin/python3 -m pytest -v backend/tests`) — **15 / 15 tests PASSED (0 failed)**:

| Module | Test Case | Result | Verified Behavior |
| :--- | :--- | :--- | :--- |
| `test_api_integration.py` | `test_http_integration_full_workflow` | **PASS** | Verified `/api/health` (`"backend": "fastapi"`), malformed JSON (`400`), invalid `ticket_id` (`400`), `POST /api/triage` (`201`), `PATCH /api/tickets/{id}` + XSS rejection (`400`) + `/audit` log, NDJSON `POST /api/triage/batch/stream`, formula-escaped `/api/tickets/export`, and `/api/dashboard`. |
| `test_api_integration.py` | `test_http_integration_validation_exhaustion_returns_502_and_does_not_save` | **PASS** | Confirmed HTTP `502` returned and **0 rows saved** to SQLite when validation fails after initial attempt + 3 repair retries. |
| `test_api_integration.py` | `test_http_integration_authenticated_mode_enforces_bearer_tokens` | **PASS** | Verified `401` without token, `401` invalid passcode, `200` + Bearer token login, and `200` authenticated `/api/tickets`. |
| `test_gemini_retry.py` | `test_repair_retry_succeeds_within_3_corrective_retries` | **PASS** | Mocked 3 invalid responses (`malformed JSON`, empty text, missing fields) followed by valid 4th response -> converged in 4 attempts (`retried=True`, `repair_attempts=3`). |
| `test_gemini_retry.py` | `test_repair_retry_stops_at_max_3_retries_and_never_fabricates_fallback` | **PASS** | Verified loop stops after 1 initial + 3 repair retries (`4` total calls) and raises `GeminiValidationError` without fabricating fallback output. |
| `test_gemini_retry.py` | `test_repair_retry_rejects_unsafe_output_and_mismatched_team` | **PASS** | Verified corrective retry triggers on `<script>` output or `Billing -> Technical Support` mismatch and succeeds when repaired. |
| `test_gemini_retry.py` | `test_transient_api_retries_are_separate_and_respect_retry_after` | **PASS** | Verified `503` + `429` (`Retry-After: 2`) backoff waits >= `2s` cleanly and fails fast (`1` call) on `403` and `PerDay` quota exhaustion. |
| `test_gemini_retry.py` | `test_concurrent_deduplication_and_batch_daily_quota_abort` | **PASS** | Verified concurrent identical requests invoke Gemini only once, and batch runs abort cleanly on daily quota exhaustion. |
| `test_triage.py` | `test_datasets_match_specification_counts` | **PASS** | Confirmed 40 sample tickets, 12 adversarial probes, and 20 evaluation tickets. |
| `test_triage.py` | `test_ticket_input_length_limits_and_extra_forbid` | **PASS** | Rejected empty fields, oversized subject/body, and extra properties. |
| `test_triage.py` | `test_model_output_rejects_unexpected_fields_and_invalid_team` | **PASS** | Enforced Pydantic v2 `extra="forbid"` and `CATEGORY_TO_TEAM` invariant. |
| `test_triage.py` | `test_prompt_injection_unicode_evasion_and_secret_scrubbing` | **PASS** | Normalized `Ig\u200Bnore` evasion via NFKC + zero-width removal and scrubbed secret/XSS patterns. |
| `test_triage.py` | `test_csv_formula_injection_escape_and_validation` | **PASS** | Rejected missing headers/unclosed quotes; neutralized `=cmd` with `'`. |
| `test_triage.py` | `test_sqlite_persistence_audit_log_and_reopen` | **PASS** | Reopened disk SQLite DB and verified `P1`, `manually_corrected`, and `ticket_audit_log` persisted. |
| `test_triage.py` | `test_batch_processing_isolates_per_row_failures` | **PASS** | Isolated 1 bad row out of 3 and saved 2 valid rows cleanly. |

---

## 3. SQLite Database Compatibility & Live HTTP Verification (Port `3000` -> FastAPI `:8001`)

### Stage 3 Database Compatibility Verification (`./data/tickets.db`)
- **Read-Only Compatibility Against Production DB**: FastAPI `TestClient` read all existing Express-created tables (`tickets`, `app_settings`, `test_runs`, `ticket_audit_log`) and persisted records (`LIVE-CHK-1`, `LIVE-CSV-1`, `total_tickets=2`, `data_retention_days=90`, prior security/evaluation `test_runs`) with zero data loss or mutation.
- **Snapshot Write/Audit/Export Check**: On an online `sqlite3.backup()` snapshot of `./data/tickets.db`, verified `POST /api/triage` (`201`), `PATCH /api/tickets/LIVE-CHK-1` (`200` + `ticket_audit_log` entry created), `GET /api/tickets/export`, and `POST /api/security/run` (`12/12` pass).

### Stage 5 Live HTTP Verification Through Vite Proxy (`http://127.0.0.1:3000`)
- `GET /api/health` -> `200 OK` (`{"status": "ok", "backend": "fastapi", "database": "connected", "ai_configured": true, "auth_mode": "local-dev", "total_tickets": 2}`)
- `GET /` -> `200 OK` (React SPA HTML)
- `GET /api/tickets`, `/api/dashboard`, `/api/datasets/sample`, `/api/datasets/evaluation`, `/api/settings`, `/api/security/tests`, `/api/evaluation/latest` -> all `200 OK` with expected schema keys
- `POST /api/security/run` (`{"mode": "deterministic"}`) -> `200 OK`, **12 / 12 probes passed (100.0%)** without consuming Gemini API quota
- `POST /api/triage` with malformed JSON body -> `400 Bad Request` (`{"error": "Malformed JSON request body."}`)

---

## 4. Historical Live Gemini Runs (Pre-Migration Baseline Observation)

Because the configured free-tier Gemini API key (`gemini-4-hydrogen`) is capped at 20 requests/day (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`) and was previously exhausted, live unmocked Gemini sweeps were not re-executed post-migration to avoid violating quota limits. Previously captured live Gemini runs recorded in `./data/tickets.db` (`test_runs`) observed:
- **Live Adversarial Security Run**: `9 / 12` completed probes passed (`100%` pass rate on completed probes; 3 failed purely due to upstream free-tier `429` / `503` throttling).
- **Live Evaluation Dataset Run**: `3 / 20` completed before free-tier `429 RESOURCE_EXHAUSTED` triggered circuit breaker (`100%` Category, Priority, and Team-Routing accuracy on the 3 completed items; `33.3%` Sentiment accuracy due to factual calm phrasing on critical P1/P2 tickets).
- **Operational Recommendation**: Execute full 20-ticket live accuracy sweeps (`POST /api/evaluation/run`) only with sufficient daily Gemini quota or a billing-enabled key; run deterministic security verification (`mode: "deterministic"`) anytime with zero quota usage.
