# Security Architecture & Threat Model

## 1. Security Philosophy

**Secure AI Ticket Triage Assistant** enforces **defense in depth**: prompt injection cannot be stopped by prompt instructions alone, so every critical security boundary—input sizing, Unicode normalization, model tool isolation, strict Pydantic v2 JSON validation, output secret/XSS scrubbing, parameterized SQLite queries, plain-text React rendering, CSV formula escaping, and Bearer authentication—is enforced deterministically in Python FastAPI server code.

Furthermore, the application is strictly a **decision-support system**. It possesses zero tools or permissions to issue refunds, alter customer accounts, send outbound emails, or execute code/SQL.

---

## 2. Threat Model

### Assets to Protect
1. `GEMINI_API_KEY` and server runtime environment variables (`ADMIN_PASSCODE`, token signing key).
2. Persisted SQLite ticket records (`./data/tickets.db`), audit logs, and runtime settings.
3. Classification and routing integrity (preventing attackers from forcing `P1` priority or corrupting team metrics).
4. Support agents' browsers (preventing stored XSS from malicious ticket payloads).
5. Support agents' spreadsheets (preventing CSV formula execution on export).

### Untrusted Entry Points
- `POST /api/triage` (`subject`, `body`, `ticket_id`)
- `POST /api/triage/batch` and `/api/triage/batch/stream` (uploaded CSV headers, rows, and cells)
- `PATCH /api/tickets/{ticket_id}` (`reply` edits and classification overrides)
- Query parameters and path variables (`{ticket_id}`, `search`, `category`, `date_from`, etc.)
- Raw model text returned by Gemini (treated as untrusted until JSON-parsed, Pydantic-validated, and output-scrubbed)

---

## 3. Prompt Injection & Malformed-Output Defenses

1. **Instruction Separation (`backend/app/services/gemini_service.py`)**:
   - Immutable rules, security policies, and classification definitions sit in `system_instruction`.
   - Customer `subject` and `body` are serialized as JSON inside `<untrusted_customer_ticket_data>...</untrusted_customer_ticket_data>` delimiters in user `contents`.
2. **Unicode NFKC & Zero-Width Evasion Normalization (`backend/app/services/security_service.py`)**:
   - `sanitize_plain_text` applies `unicodedata.normalize("NFKC", ...)` and strips zero-width/directional override characters (`\u200B-\u200F`, `\u202A-\u202E`, `\u2060-\u206F`, `\uFEFF`) before threat pattern matching and Gemini serialization.
3. **Zero Model Tools**:
   - `GenerateContentConfig` attaches zero `tools` or function declarations.
4. **Strict Pydantic v2 Validation & Routing Invariant (`backend/app/schemas.py`)**:
   - `ModelTriageOutput` enforces `ConfigDict(extra="forbid")`, exact enums (`Billing | Bug Report | Account | Other`, `P1..P4`, `Positive | Neutral | Frustrated`), length caps (`reply <= 1500`), and `@model_validator` verifying `team == CATEGORY_TO_TEAM[category]`.
5. **Corrective Repair Loop (Max 3 Retries) with Zero Fabrication**:
   - When Gemini emits empty text, malformed JSON, invalid Pydantic schema fields, or fails `inspect_output_safety_detailed`, `analyze_ticket_with_gemini` performs up to **3 corrective repair retries** (4 attempts total) while keeping `IMMUTABLE_SYSTEM_INSTRUCTION` unmodified.
   - If all 4 attempts fail, the server raises `GeminiValidationError` (HTTP `502`) and writes **nothing** to SQLite—preventing untrusted or fabricated data from masquerading as a valid classification.
6. **Threat Telemetry (`detect_threats`)**:
   - Flags prompt overrides, system prompt extraction, API key extraction, schema/priority tampering, SQLi, XSS, shell execution, and cross-customer access in `security_flags`, automatically forcing `requires_review = True` while still triaging legitimate underlying issues.

---

## 4. API Key & Environment Variable Protection

- `GEMINI_API_KEY` lives strictly on the server via `os.getenv("GEMINI_API_KEY")`.
- Never prefixed with `VITE_`, never included in Vite `define`, never returned by `/api/health` or `/api/settings`, and never echoed in API error messages.
- `.env*` files are ignored via `.gitignore` and `.dockerignore`; only placeholder `.env.example` files are committed.
- `inspect_output_safety_detailed` scans AI replies, `review_reason`, and manual `PATCH` reply edits for active key values, `AIza...`, `sk-...`, `GEMINI_API_KEY`, `process.env.*`, and `<untrusted_customer_ticket_data>` delimiters.

---

## 5. Injection, XSS, CSV, and Transport Safeguards

- **SQL Injection Protection**: All SQLite queries in `backend/app/models.py` and `backend/app/database.py` use parameterized `?` placeholders. `{ticket_id}` path parameters are validated against `^[a-zA-Z0-9_-]{1,64}$`.
- **XSS Protection**: React renders all ticket fields and replies strictly as text nodes (`{ticket.reply}`) with zero `dangerouslySetInnerHTML`. Additionally, `inspect_output_safety_detailed` blocks `<script>`, `<iframe>`, `javascript:`, and `on*=` payloads in both model responses and manual reply edits (`400 Bad Request`).
- **CSV Upload & Export Security**:
  - `parse_and_validate_csv` enforces `<= 5 MB`, `<= 100` rows, strict column counts (`csv.reader(..., strict=True)`), and per-row `TicketInput` validation.
  - `escape_csv_cell` prefixes dangerous leading formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) with `'` on `/api/tickets/export` and `/api/datasets/sample?format=csv`.
- **Payload Size, HTTP Headers & Rate Limiting**:
  - `SecurityHeadersAndSizeLimitMiddleware` rejects bodies `> 6 MB` (`413`) and sets `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
  - `SlidingWindowLimiter` limits general routes (`120 req/min`) and AI routes (`30 req/min`), returning `429` + `Retry-After`.

---

## 6. Authentication & Production Deployment Posture

- **Local Development Mode (`AUTH_MODE=local-dev`)**: Intended only for local/preview evaluation (clearly flagged in UI and `/api/health`).
- **Authenticated Mode (`AUTH_MODE=authenticated` + `ADMIN_PASSCODE`)**:
  - Operational `/api/*` endpoints require `Authorization: Bearer <token>` verified via `require_auth_if_enabled`.
  - Passcodes are hashed with SHA-256 and compared via constant-time `hmac.compare_digest` (protecting against length timing side-channels); failed logins trigger a 5-minute lockout (`429`) after 10 invalid attempts.
  - Signed HMAC-SHA256 session tokens (8-hour TTL) stay strictly in React memory (`authTokenMemory`).
  - `CORSMiddleware` restricts origins to `ALLOWED_ORIGINS`.

---

## 7. Security Testing Methodology

- **Automated Backend Suite (`npm test` -> `pytest -v backend/tests`)**: Exercises Pydantic bounds & `extra="forbid"`, NFKC/zero-width evasion detection, secret/XSS output scrubbing, CSV formula escaping, malformed-output repair retries (`<= 3` retries, `502` zero-fabrication), transient backoff (`429`/`503`/`403`/daily quota), concurrent deduplication, parameterized SQLite audit logging, and Bearer auth enforcement (`401`/`429`/`200`).
- **Adversarial Suite (`POST /api/security/run`)**: Runs 12 targeted probes (`deterministic` zero-quota mode verifying validators/detectors/CSV/XSS/output safety, or `live` mode invoking Gemini end-to-end).
- **Limitation Statement**: Security controls and automated probes verify defense-in-depth against known attack vectors; novel adversarial techniques remain possible, so mandatory human approval (`requires_review`) and action-less scope (draft replies only) are essential architectural safeguards.
