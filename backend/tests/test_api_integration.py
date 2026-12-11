import json
import os
import tempfile
from fastapi.testclient import TestClient
from app.auth import reset_auth_state_for_tests
from app.database import init_db
from app.main import create_app
from app.rate_limit import ai_limiter, general_limiter
from app.schemas import ModelTriageOutput, TicketInput
from app.services.gemini_service import GeminiTriageOutcome, GeminiValidationError


def _make_client(*, auth_enforced: bool = False, passcode: str = "", fail_validation: bool = False):
    tmpdir = tempfile.TemporaryDirectory()
    db_file = os.path.join(tmpdir.name, "integration.db")
    init_db(db_file)
    reset_auth_state_for_tests()
    general_limiter.reset()
    ai_limiter.reset()

    def fake_analyzer(ticket: TicketInput) -> GeminiTriageOutcome:
        if fail_validation:
            raise GeminiValidationError(
                "AI response failed strict schema or safety validation after 3 corrective retries (Malformed JSON). No classification was fabricated or saved.",
                attempts=4,
            )
        is_billing = "billing" in ticket.subject.lower()
        return GeminiTriageOutcome(
            result=ModelTriageOutput(
                category="Billing" if is_billing else "Account",
                priority="P2",
                sentiment="Neutral",
                team="Payments Team" if is_billing else "Account Support",
                reply="Thank you for reaching out. Our team is reviewing your request.",
                requires_review=False,
                review_reason=None,
            ),
            security_flags=[],
            retried=False,
        )

    app = create_app(
        db_path=db_file,
        analyzer=fake_analyzer,
        auth_override=(auth_enforced, passcode),
        disable_rate_limit=True,
    )
    return TestClient(app), tmpdir


def test_http_integration_full_workflow():
    client, tmpdir = _make_client()
    try:
        # 1. Health endpoint
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        health_json = health_res.json()
        assert health_json["status"] == "ok"
        assert health_json["backend"] == "fastapi"
        assert health_json["database"] == "connected"
        assert health_json["auth_mode"] == "local-dev"

        # 2. Malformed JSON rejection -> 400
        bad_json_res = client.post(
            "/api/triage",
            content='{"subject": "Broken',
            headers={"Content-Type": "application/json"},
        )
        assert bad_json_res.status_code == 400

        # 3. Invalid ticket_id param validation -> 400
        bad_id_res = client.get("/api/tickets/bad$id")
        assert bad_id_res.status_code == 400

        # 4. Create single ticket -> 201
        create_res = client.post(
            "/api/triage",
            json={
                "ticket_id": "HTTP-1",
                "subject": "Billing duplicate invoice",
                "body": "Please check my latest invoice charge.",
            },
        )
        assert create_res.status_code == 201
        create_json = create_res.json()
        assert create_json["duplicate"] is False
        assert create_json["ticket"]["team"] == "Payments Team"

        # 5. Manual PATCH updates ticket, rejects XSS, and writes audit log
        patch_res = client.patch(
            "/api/tickets/HTTP-1",
            json={"priority": "P1", "requires_review": True, "review_reason": "Escalated by QA"},
        )
        assert patch_res.status_code == 200

        xss_res = client.patch(
            "/api/tickets/HTTP-1",
            json={"reply": "<script>alert(1)</script>Hello"},
        )
        assert xss_res.status_code == 400

        audit_res = client.get("/api/tickets/HTTP-1/audit")
        assert audit_res.status_code == 200
        entries = audit_res.json()["entries"]
        assert any(e["field_name"] == "priority" and e["new_value"] == "P1" for e in entries)

        # 6. Streaming NDJSON CSV batch triage
        csv_payload = "\n".join(
            [
                "ticket_id,subject,body",
                'HTTP-CSV-1,"=cmd|\'/C calc\'!A0","Cannot access my account login"',
                'HTTP-CSV-2,"Billing inquiry","Question about VAT invoice"',
            ]
        )
        stream_res = client.post("/api/triage/batch/stream", json={"csv_text": csv_payload})
        assert stream_res.status_code == 200
        events = [json.loads(line) for line in stream_res.text.strip().splitlines() if line.strip()]
        complete_evt = next((e for e in events if e.get("type") == "complete"), None)
        assert complete_evt is not None
        assert complete_evt["summary"]["processed_count"] == 2

        # 7. Export CSV neutralizes formula injection
        export_res = client.get("/api/tickets/export")
        assert export_res.status_code == 200
        assert "\"'=cmd" in export_res.text

        # 8. Dashboard reflects all 3 persisted tickets + distributions
        dash_res = client.get("/api/dashboard")
        assert dash_res.status_code == 200
        dash_json = dash_res.json()
        assert dash_json["summary"]["total_tickets"] == 3
        assert dash_json["summary"]["critical_tickets"] == 1
        assert "distributions" in dash_json
        assert "trends" in dash_json

        # 9. Deterministic security suite passes 12/12 with 0 Gemini calls
        sec_res = client.post("/api/security/run", json={"mode": "deterministic"})
        assert sec_res.status_code == 200
        sec_summary = sec_res.json()["summary"]
        assert sec_summary["mode"] == "deterministic"
        assert sec_summary["total"] == 12
        assert sec_summary["passed"] == 12

        # 10. Settings update & datasets
        sample_res = client.get("/api/datasets/sample")
        assert sample_res.status_code == 200
        assert sample_res.json()["count"] == 40
        eval_res = client.get("/api/datasets/evaluation")
        assert eval_res.status_code == 200
        assert eval_res.json()["count"] == 20
        set_res = client.patch("/api/settings", json={"data_retention_days": 30})
        assert set_res.status_code == 200
        assert set_res.json()["data_retention_days"] == 30
    finally:
        tmpdir.cleanup()


def test_http_integration_validation_exhaustion_returns_502_and_does_not_save():
    client, tmpdir = _make_client(fail_validation=True)
    try:
        res = client.post(
            "/api/triage",
            json={
                "ticket_id": "FAIL-NO-FAKE-1",
                "subject": "Cannot export PDF",
                "body": "Export crashes with unknown error.",
            },
        )
        assert res.status_code == 502
        assert "No classification was fabricated" in res.json()["error"]

        check_res = client.get("/api/tickets/FAIL-NO-FAKE-1")
        assert check_res.status_code == 404
    finally:
        tmpdir.cleanup()


def test_http_integration_authenticated_mode_enforces_bearer_tokens():
    client, tmpdir = _make_client(auth_enforced=True, passcode="test-operator-pass-99")
    try:
        unauth = client.get("/api/tickets")
        assert unauth.status_code == 401

        bad_login = client.post("/api/auth/login", json={"passcode": "wrong"})
        assert bad_login.status_code == 401

        good_login = client.post("/api/auth/login", json={"passcode": "test-operator-pass-99"})
        assert good_login.status_code == 200
        token = good_login.json()["token"]
        assert token

        authed = client.get("/api/tickets", headers={"Authorization": f"Bearer {token}"})
        assert authed.status_code == 200
    finally:
        tmpdir.cleanup()
