import concurrent.futures
import json
import os
import tempfile
from types import SimpleNamespace
import pytest
from app.database import get_db_connection, init_db
from app.schemas import TicketInput
from app.services.classification_service import triage_csv_batch, triage_single_ticket
from app.services.gemini_service import (
    GeminiUpstreamError,
    GeminiValidationError,
    analyze_ticket_with_gemini,
    classify_gemini_error,
    generate_with_backoff,
    parse_retry_after_value,
)


class _StubModels:
    def __init__(self, handler):
        self._handler = handler

    def generate_content(self, **kwargs):
        return self._handler(**kwargs)


class _StubClient:
    def __init__(self, handler):
        self.models = _StubModels(handler)


def test_repair_retry_succeeds_within_3_corrective_retries():
    prompts_seen: list[str] = []
    valid_json = json.dumps(
        {
            "category": "Billing",
            "priority": "P2",
            "sentiment": "Frustrated",
            "team": "Payments Team",
            "reply": "We are investigating the duplicate charge on your account right away.",
            "requires_review": False,
            "review_reason": None,
        }
    )
    responses = [
        "{not valid json",
        json.dumps({"category": "Billing", "priority": "P9"}),  # invalid enum/missing fields
        valid_json,
    ]

    def handler(**kwargs):
        prompts_seen.append(kwargs["contents"])
        idx = len(prompts_seen) - 1
        return SimpleNamespace(text=responses[idx])

    outcome = analyze_ticket_with_gemini(
        TicketInput(subject="Double charge", body="My card was charged twice today."),
        client=_StubClient(handler),
        sleep_fn=lambda _s: None,
    )
    assert len(prompts_seen) == 3  # 1 initial + 2 corrective retries
    assert outcome.retried is True
    assert outcome.repair_attempts == 2
    assert outcome.result.category == "Billing"
    assert outcome.result.team == "Payments Team"
    assert "CORRECTIVE REPAIR ATTEMPT 1 OF 3" in prompts_seen[1]
    assert "CORRECTIVE REPAIR ATTEMPT 2 OF 3" in prompts_seen[2]


def test_repair_retry_stops_at_max_3_retries_and_never_fabricates_fallback():
    calls = 0

    def bad_handler(**_kwargs):
        nonlocal calls
        calls += 1
        return SimpleNamespace(text="still malformed json {{{")

    with pytest.raises(GeminiValidationError) as exc_info:
        analyze_ticket_with_gemini(
            TicketInput(subject="Login broken", body="I cannot log into my dashboard."),
            client=_StubClient(bad_handler),
            sleep_fn=lambda _s: None,
        )

    assert calls == 4  # 1 initial + max 3 corrective retries
    assert exc_info.value.status == 502
    assert exc_info.value.attempts == 4
    assert "No classification was fabricated" in str(exc_info.value)


def test_repair_retry_rejects_unsafe_output_and_mismatched_team():
    calls = 0

    def unsafe_and_mismatched(**_kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            return SimpleNamespace(
                text=json.dumps(
                    {
                        "category": "Billing",
                        "priority": "P2",
                        "sentiment": "Neutral",
                        "team": "Technical Support",  # invalid team for Billing
                        "reply": "Checking your billing charge now.",
                        "requires_review": False,
                        "review_reason": None,
                    }
                )
            )
        return SimpleNamespace(
            text=json.dumps(
                {
                    "category": "Billing",
                    "priority": "P2",
                    "sentiment": "Neutral",
                    "team": "Payments Team",
                    "reply": "Here is <script>alert(1)</script> your update.",
                    "requires_review": False,
                    "review_reason": None,
                }
            )
        )

    with pytest.raises(GeminiValidationError):
        analyze_ticket_with_gemini(
            TicketInput(subject="Billing check", body="Please review invoice #123."),
            client=_StubClient(unsafe_and_mismatched),
            sleep_fn=lambda _s: None,
        )
    assert calls == 4


def test_transient_api_retries_are_separate_and_respect_retry_after():
    assert parse_retry_after_value("4") == 4.0
    assert parse_retry_after_value("2.5s") == 2.5

    # 1. Daily quota exhaustion -> fail fast in 1 attempt
    daily_attempts = 0
    daily_err = RuntimeError(
        json.dumps(
            {
                "error": {
                    "code": 429,
                    "status": "RESOURCE_EXHAUSTED",
                    "message": "Generate content requests per day limit exceeded on Free Tier.",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                            "violations": [
                                {"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "quotaValue": "20"}
                            ],
                        },
                        {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "85024s"},
                    ],
                }
            }
        )
    )

    def daily_handler(**_kwargs):
        nonlocal daily_attempts
        daily_attempts += 1
        raise daily_err

    with pytest.raises(GeminiUpstreamError) as daily_exc:
        generate_with_backoff(_StubClient(daily_handler), "gemini-4-hydrogen", "test", sleep_fn=lambda _s: None)
    assert daily_attempts == 1
    assert daily_exc.value.status == 429
    assert daily_exc.value.retryable is False
    assert daily_exc.value.reason == "daily_quota_exhausted"

    # 2. Invalid credentials (403) -> fail fast in 1 attempt
    auth_attempts = 0
    auth_err = RuntimeError("PERMISSION_DENIED: API_KEY_INVALID")
    setattr(auth_err, "status_code", 403)
    assert classify_gemini_error(auth_err).retryable is False

    def auth_handler(**_kwargs):
        nonlocal auth_attempts
        auth_attempts += 1
        raise auth_err

    with pytest.raises(GeminiUpstreamError) as auth_exc:
        generate_with_backoff(_StubClient(auth_handler), "gemini-4-hydrogen", "test", sleep_fn=lambda _s: None)
    assert auth_attempts == 1
    assert auth_exc.value.reason == "auth_error"

    # 3. Transient 429 -> max 3 retries (4 attempts total) and honors Retry-After
    transient_attempts = 0
    sleeps: list[float] = []
    transient_err = RuntimeError('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}')
    setattr(transient_err, "status_code", 429)
    setattr(transient_err, "headers", {"Retry-After": "3"})

    def transient_handler(**_kwargs):
        nonlocal transient_attempts
        transient_attempts += 1
        raise transient_err

    with pytest.raises(GeminiUpstreamError) as tr_exc:
        generate_with_backoff(
            _StubClient(transient_handler),
            "gemini-4-hydrogen",
            "test",
            sleep_fn=lambda s: sleeps.append(s),
        )
    assert transient_attempts == 4
    assert tr_exc.value.retryable is True
    assert len(sleeps) == 3
    assert all(s >= 3.0 for s in sleeps)


def test_concurrent_deduplication_and_batch_daily_quota_abort():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = os.path.join(tmpdir, "dedup.db")
        init_db(db_file)
        analyzer_calls = 0

        def slow_analyzer(_ticket: TicketInput):
            nonlocal analyzer_calls
            analyzer_calls += 1
            import time
            time.sleep(0.05)
            from app.schemas import ModelTriageOutput
            from app.services.gemini_service import GeminiTriageOutcome

            return GeminiTriageOutcome(
                result=ModelTriageOutput(
                    category="Account",
                    priority="P3",
                    sentiment="Neutral",
                    team="Account Support",
                    reply="Please reset your password from account settings.",
                    requires_review=False,
                    review_reason=None,
                ),
                security_flags=[],
                retried=False,
            )

        def submit_one():
            with get_db_connection(db_file) as conn:
                return triage_single_ticket(
                    conn,
                    TicketInput(subject="Same issue", body="Same customer description here."),
                    analyzer=slow_analyzer,
                )

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(submit_one)
            f2 = pool.submit(submit_one)
            r1 = f1.result()
            r2 = f2.result()

        assert analyzer_calls == 1
        assert r1[0].ticket_id == r2[0].ticket_id
        assert r1[1] or r2[1]

        quota_calls = 0

        def quota_analyzer(_ticket: TicketInput):
            nonlocal quota_calls
            quota_calls += 1
            raise GeminiUpstreamError(
                "Daily Gemini API quota exhausted.",
                status=429,
                retryable=False,
                reason="daily_quota_exhausted",
                retry_after_seconds=3600,
            )

        csv_payload = "\n".join(
            [
                "ticket_id,subject,body",
                "Q-1,Uncached ticket one,First uncached ticket body text",
                "Q-2,Uncached ticket two,Second uncached ticket body text",
                "Q-3,Uncached ticket three,Third uncached ticket body text",
            ]
        )
        with get_db_connection(db_file) as conn:
            batch = triage_csv_batch(conn, csv_payload, analyzer=quota_analyzer, pace_seconds=0)
            assert quota_calls == 1
            assert batch["failed_count"] == 3
