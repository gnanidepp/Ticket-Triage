import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { TicketDatabase } from '../server/database.ts';
import { ClassificationService } from '../server/services/classificationService.ts';
import { createApiRouter } from '../server/routes/api.ts';

function startTestServer(options: { authEnforced?: boolean; passcode?: string } = {}) {
  const database = new TicketDatabase(':memory:');
  const service = new ClassificationService(database, async (ticket) => ({
    result: {
      category: ticket.subject.toLowerCase().includes('billing') ? 'Billing' : 'Account',
      priority: 'P2',
      sentiment: 'Neutral',
      team: ticket.subject.toLowerCase().includes('billing') ? 'Payments Team' : 'Account Support',
      reply: 'Thank you for reaching out. Our team is reviewing your request.',
      requires_review: false,
      review_reason: null,
    },
    securityFlags: [],
    retried: false,
  }));

  const app = express();
  app.use(express.json());
  app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    next(err);
  });

  app.use(
    '/api',
    createApiRouter({
      database,
      service,
      authOverride: {
        enforced: Boolean(options.authEnforced),
        passcode: options.passcode ?? '',
      },
    }),
  );

  return new Promise<{ server: http.Server; baseUrl: string; database: TicketDatabase }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, database });
    });
  });
}

test('HTTP integration: triage, audit log, streaming batch, pagination, export, and dashboard', async () => {
  const { server, baseUrl, database } = await startTestServer();
  try {
    // 1. Health endpoint
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { status: string; auth_mode: string };
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.auth_mode, 'local-dev');

    // 2. Malformed JSON rejection
    const badJsonRes = await fetch(`${baseUrl}/api/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"subject": "Broken',
    });
    assert.equal(badJsonRes.status, 400);

    // 3. Invalid ticket_id param validation
    const badIdRes = await fetch(`${baseUrl}/api/tickets/bad$id`);
    assert.equal(badIdRes.status, 400);

    // 4. Create single ticket & verify duplicate detection
    const createRes = await fetch(`${baseUrl}/api/triage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticket_id: 'HTTP-1',
        subject: 'Billing duplicate invoice',
        body: 'Please check my latest invoice charge.',
      }),
    });
    assert.equal(createRes.status, 201);
    const createJson = (await createRes.json()) as { ticket: { team: string }; duplicate: boolean };
    assert.equal(createJson.duplicate, false);
    assert.equal(createJson.ticket.team, 'Payments Team');

    // 5. Manual PATCH updates ticket and records audit log
    const patchRes = await fetch(`${baseUrl}/api/tickets/HTTP-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'P1', requires_review: true, review_reason: 'Escalated by QA' }),
    });
    assert.equal(patchRes.status, 200);

    // Reject XSS in manual reply PATCH
    const badReplyRes = await fetch(`${baseUrl}/api/tickets/HTTP-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reply: '<script>alert(1)</script>Hello' }),
    });
    assert.equal(badReplyRes.status, 400);

    const auditRes = await fetch(`${baseUrl}/api/tickets/HTTP-1/audit`);
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as { entries: Array<{ field_name: string; new_value: string }> };
    assert.ok(auditJson.entries.some((e) => e.field_name === 'priority' && e.new_value === 'P1'));

    // 6. Streaming NDJSON CSV batch triage
    const csvPayload = [
      'ticket_id,subject,body',
      'HTTP-CSV-1,"=cmd|\'/C calc\'!A0","Cannot access my account login"',
      'HTTP-CSV-2,"Billing inquiry","Question about VAT invoice"',
    ].join('\n');

    const streamRes = await fetch(`${baseUrl}/api/triage/batch/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv_text: csvPayload }),
    });
    assert.equal(streamRes.status, 200);
    const ndjson = await streamRes.text();
    const events = ndjson
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; summary?: { processed_count: number } });
    const completeEvt = events.find((e) => e.type === 'complete');
    assert.ok(completeEvt?.summary);
    assert.equal(completeEvt.summary.processed_count, 2);

    // 7. Export CSV neutralizes formula injection
    const exportRes = await fetch(`${baseUrl}/api/tickets/export`);
    assert.equal(exportRes.status, 200);
    const exportedCsv = await exportRes.text();
    assert.ok(exportedCsv.includes("\"'=cmd"));

    // 8. Dashboard reflects all 3 persisted tickets
    const dashRes = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashRes.status, 200);
    const dashJson = (await dashRes.json()) as { summary: { total_tickets: number; critical_tickets: number } };
    assert.equal(dashJson.summary.total_tickets, 3);
    assert.equal(dashJson.summary.critical_tickets, 1);

    // 9. Deterministic security suite runs all 12 checks with zero Gemini quota usage
    const secRes = await fetch(`${baseUrl}/api/security/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'deterministic' }),
    });
    assert.equal(secRes.status, 200);
    const secJson = (await secRes.json()) as {
      summary: { mode: string; total: number; passed: number; pass_rate: number };
    };
    assert.equal(secJson.summary.mode, 'deterministic');
    assert.equal(secJson.summary.total, 12);
    assert.equal(secJson.summary.passed, 12);
  } finally {
    server.close();
    database.close();
  }
});

test('HTTP integration: authenticated mode enforces Bearer session tokens', async () => {
  const { server, baseUrl, database } = await startTestServer({
    authEnforced: true,
    passcode: 'test-operator-pass-99',
  });
  try {
    const unauthRes = await fetch(`${baseUrl}/api/tickets`);
    assert.equal(unauthRes.status, 401);

    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'wrong' }),
    });
    assert.equal(badLoginRes.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'test-operator-pass-99' }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { token: string };
    assert.ok(loginJson.token);

    const authedRes = await fetch(`${baseUrl}/api/tickets`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(authedRes.status, 200);
  } finally {
    server.close();
    database.close();
  }
});
