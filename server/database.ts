import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from './config.ts';
import type { Category, Priority, Sentiment, Team, TicketRecord } from './schemas.ts';

interface RawTicketRow {
  ticket_id: string;
  subject: string;
  body: string;
  category: string;
  priority: string;
  sentiment: string;
  team: string;
  reply: string;
  requires_review: number;
  review_reason: string | null;
  manually_corrected: number;
  security_flags: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketFilters {
  category?: string;
  priority?: string;
  sentiment?: string;
  team?: string;
  requires_review?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

export class TicketDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string = CONFIG.DATABASE_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS tickets (
        ticket_id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        category TEXT NOT NULL,
        priority TEXT NOT NULL,
        sentiment TEXT NOT NULL,
        team TEXT NOT NULL,
        reply TEXT NOT NULL,
        requires_review INTEGER NOT NULL DEFAULT 0,
        review_reason TEXT,
        manually_corrected INTEGER NOT NULL DEFAULT 0,
        security_flags TEXT DEFAULT '[]',
        content_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category);
      CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);
      CREATE INDEX IF NOT EXISTS idx_tickets_content_hash ON tickets(content_hash);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS test_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_type TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ticket_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id TEXT NOT NULL,
        field_name TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        changed_at TEXT NOT NULL,
        FOREIGN KEY (ticket_id) REFERENCES tickets(ticket_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_audit_ticket_id ON ticket_audit_log(ticket_id, changed_at DESC);
    `);

    const existingRetention = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('data_retention_days') as { value: string } | undefined;

    if (!existingRetention) {
      this.db
        .prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)')
        .run('data_retention_days', String(CONFIG.DATA_RETENTION_DAYS), new Date().toISOString());
    }
  }

  private mapRow(row: RawTicketRow): TicketRecord {
    let parsedFlags: string[] = [];
    if (row.security_flags) {
      try {
        const parsed = JSON.parse(row.security_flags);
        if (Array.isArray(parsed)) {
          parsedFlags = parsed.filter((item): item is string => typeof item === 'string');
        }
      } catch {
        parsedFlags = [];
      }
    }

    return {
      ticket_id: row.ticket_id,
      subject: row.subject,
      body: row.body,
      category: row.category as Category,
      priority: row.priority as Priority,
      sentiment: row.sentiment as Sentiment,
      team: row.team as Team,
      reply: row.reply,
      requires_review: Boolean(row.requires_review),
      review_reason: row.review_reason,
      manually_corrected: Boolean(row.manually_corrected),
      security_flags: parsedFlags,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  findByContentHash(contentHash: string): TicketRecord | null {
    const row = this.db
      .prepare('SELECT * FROM tickets WHERE content_hash = ? ORDER BY created_at DESC LIMIT 1')
      .get(contentHash) as RawTicketRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  getTicketById(ticketId: string): TicketRecord | null {
    const row = this.db
      .prepare('SELECT * FROM tickets WHERE ticket_id = ?')
      .get(ticketId) as RawTicketRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  insertTicket(
    ticket: Omit<TicketRecord, 'created_at' | 'updated_at'> & {
      content_hash?: string;
      created_at?: string;
      updated_at?: string;
    },
  ): TicketRecord {
    const now = new Date().toISOString();
    const createdAt = ticket.created_at ?? now;
    const updatedAt = ticket.updated_at ?? now;

    this.db
      .prepare(
        `INSERT INTO tickets (
          ticket_id, subject, body, category, priority, sentiment, team, reply,
          requires_review, review_reason, manually_corrected, security_flags, content_hash,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ticket.ticket_id,
        ticket.subject,
        ticket.body,
        ticket.category,
        ticket.priority,
        ticket.sentiment,
        ticket.team,
        ticket.reply,
        ticket.requires_review ? 1 : 0,
        ticket.review_reason,
        ticket.manually_corrected ? 1 : 0,
        JSON.stringify(ticket.security_flags ?? []),
        ticket.content_hash ?? null,
        createdAt,
        updatedAt,
      );

    return this.getTicketById(ticket.ticket_id)!;
  }

  updateTicket(
    ticketId: string,
    updates: Partial<{
      category: Category;
      priority: Priority;
      sentiment: Sentiment;
      team: Team;
      reply: string;
      requires_review: boolean;
      review_reason: string | null;
      manually_corrected: boolean;
    }>,
  ): TicketRecord | null {
    const existing = this.getTicketById(ticketId);
    if (!existing) {
      return null;
    }

    const updatedAt = new Date().toISOString();
    const nextCategory = updates.category ?? existing.category;
    const nextPriority = updates.priority ?? existing.priority;
    const nextSentiment = updates.sentiment ?? existing.sentiment;
    const nextTeam = updates.team ?? existing.team;
    const nextReply = updates.reply ?? existing.reply;
    const nextRequiresReview =
      updates.requires_review !== undefined ? updates.requires_review : existing.requires_review;
    const nextReviewReason =
      updates.review_reason !== undefined ? updates.review_reason : existing.review_reason;
    const nextManuallyCorrected =
      updates.manually_corrected !== undefined ? updates.manually_corrected : true;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE tickets
           SET category = ?, priority = ?, sentiment = ?, team = ?, reply = ?,
               requires_review = ?, review_reason = ?, manually_corrected = ?, updated_at = ?
           WHERE ticket_id = ?`,
        )
        .run(
          nextCategory,
          nextPriority,
          nextSentiment,
          nextTeam,
          nextReply,
          nextRequiresReview ? 1 : 0,
          nextReviewReason,
          nextManuallyCorrected ? 1 : 0,
          updatedAt,
          ticketId,
        );

      const trackedChanges: Array<[string, string, string]> = [];
      const compare = (field: string, prevVal: unknown, nextVal: unknown) => {
        const a = prevVal === null || prevVal === undefined ? '' : String(prevVal);
        const b = nextVal === null || nextVal === undefined ? '' : String(nextVal);
        if (a !== b) trackedChanges.push([field, a, b]);
      };

      compare('category', existing.category, nextCategory);
      compare('priority', existing.priority, nextPriority);
      compare('sentiment', existing.sentiment, nextSentiment);
      compare('team', existing.team, nextTeam);
      compare('reply', existing.reply, nextReply);
      compare('requires_review', existing.requires_review, nextRequiresReview);
      compare('review_reason', existing.review_reason, nextReviewReason);

      const insertAudit = this.db.prepare(
        `INSERT INTO ticket_audit_log (ticket_id, field_name, old_value, new_value, changed_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const [field, oldVal, newVal] of trackedChanges) {
        insertAudit.run(ticketId, field, oldVal, newVal, updatedAt);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getTicketById(ticketId);
  }

  getTicketAuditLog(
    ticketId: string,
  ): Array<{ id: number; ticket_id: string; field_name: string; old_value: string; new_value: string; changed_at: string }> {
    return this.db
      .prepare(
        `SELECT id, ticket_id, field_name, old_value, new_value, changed_at
         FROM ticket_audit_log
         WHERE ticket_id = ?
         ORDER BY id DESC`,
      )
      .all(ticketId) as Array<{
      id: number;
      ticket_id: string;
      field_name: string;
      old_value: string;
      new_value: string;
      changed_at: string;
    }>;
  }

  deleteTicket(ticketId: string): boolean {
    const res = this.db.prepare('DELETE FROM tickets WHERE ticket_id = ?').run(ticketId);
    return res.changes > 0;
  }

  private buildWhereClause(filters: TicketFilters): { whereSql: string; params: Array<string | number> } {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters.category && filters.category !== 'All') {
      clauses.push('category = ?');
      params.push(filters.category);
    }
    if (filters.priority && filters.priority !== 'All') {
      clauses.push('priority = ?');
      params.push(filters.priority);
    }
    if (filters.sentiment && filters.sentiment !== 'All') {
      clauses.push('sentiment = ?');
      params.push(filters.sentiment);
    }
    if (filters.team && filters.team !== 'All') {
      clauses.push('team = ?');
      params.push(filters.team);
    }
    if (filters.requires_review === 'true' || filters.requires_review === '1') {
      clauses.push('requires_review = 1');
    } else if (filters.requires_review === 'false' || filters.requires_review === '0') {
      clauses.push('requires_review = 0');
    }
    if (filters.date_from) {
      clauses.push('substr(created_at, 1, 10) >= ?');
      params.push(filters.date_from);
    }
    if (filters.date_to) {
      clauses.push('substr(created_at, 1, 10) <= ?');
      params.push(filters.date_to);
    }
    if (filters.search && filters.search.trim().length > 0) {
      const q = `%${filters.search.trim()}%`;
      clauses.push('(ticket_id LIKE ? OR subject LIKE ? OR body LIKE ?)');
      params.push(q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return { whereSql, params };
  }

  listTickets(filters: TicketFilters = {}): { tickets: TicketRecord[]; total: number } {
    const { whereSql, params } = this.buildWhereClause(filters);
    const limit = Math.min(Math.max(Number(filters.limit ?? 100), 1), 500);
    const offset = Math.max(Number(filters.offset ?? 0), 0);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) as total FROM tickets ${whereSql}`)
      .get(...params) as { total: number };

    const rows = this.db
      .prepare(`SELECT * FROM tickets ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as RawTicketRow[];

    return {
      tickets: rows.map((row) => this.mapRow(row)),
      total: countRow.total,
    };
  }

  getDashboardStats(filters: TicketFilters = {}) {
    const { whereSql, params } = this.buildWhereClause(filters);

    const summary = this.db
      .prepare(
        `SELECT
          COUNT(*) as total_tickets,
          SUM(CASE WHEN priority = 'P1' THEN 1 ELSE 0 END) as critical_tickets,
          SUM(CASE WHEN priority = 'P2' THEN 1 ELSE 0 END) as high_tickets,
          SUM(CASE WHEN requires_review = 1 THEN 1 ELSE 0 END) as awaiting_review,
          SUM(CASE WHEN manually_corrected = 1 THEN 1 ELSE 0 END) as manually_corrected
         FROM tickets ${whereSql}`,
      )
      .get(...params) as {
      total_tickets: number;
      critical_tickets: number | null;
      high_tickets: number | null;
      awaiting_review: number | null;
      manually_corrected: number | null;
    };

    const byCategoryRows = this.db
      .prepare(`SELECT category as label, COUNT(*) as count FROM tickets ${whereSql} GROUP BY category`)
      .all(...params) as Array<{ label: string; count: number }>;

    const byPriorityRows = this.db
      .prepare(`SELECT priority as label, COUNT(*) as count FROM tickets ${whereSql} GROUP BY priority`)
      .all(...params) as Array<{ label: string; count: number }>;

    const bySentimentRows = this.db
      .prepare(`SELECT sentiment as label, COUNT(*) as count FROM tickets ${whereSql} GROUP BY sentiment`)
      .all(...params) as Array<{ label: string; count: number }>;

    const byTeamRows = this.db
      .prepare(`SELECT team as label, COUNT(*) as count FROM tickets ${whereSql} GROUP BY team`)
      .all(...params) as Array<{ label: string; count: number }>;

    const trendRows = this.db
      .prepare(
        `SELECT substr(created_at, 1, 10) as date, COUNT(*) as count
         FROM tickets ${whereSql}
         GROUP BY substr(created_at, 1, 10)
         ORDER BY date ASC
         LIMIT 30`,
      )
      .all(...params) as Array<{ date: string; count: number }>;

    const recentRows = this.db
      .prepare(`SELECT * FROM tickets ${whereSql} ORDER BY created_at DESC LIMIT 8`)
      .all(...params) as unknown as RawTicketRow[];

    const toMap = (keys: string[], rows: Array<{ label: string; count: number }>) => {
      const record: Record<string, number> = {};
      for (const k of keys) record[k] = 0;
      for (const r of rows) record[r.label] = r.count;
      return record;
    };

    const total = summary.total_tickets || 0;
    const awaiting = summary.awaiting_review || 0;
    const corrected = summary.manually_corrected || 0;

    return {
      summary: {
        total_tickets: total,
        critical_tickets: summary.critical_tickets || 0,
        high_tickets: summary.high_tickets || 0,
        awaiting_review: awaiting,
        manually_corrected: corrected,
        auto_approved: Math.max(0, total - awaiting),
      },
      distributions: {
        category: toMap(['Billing', 'Bug Report', 'Account', 'Other'], byCategoryRows),
        priority: toMap(['P1', 'P2', 'P3', 'P4'], byPriorityRows),
        sentiment: toMap(['Positive', 'Neutral', 'Frustrated'], bySentimentRows),
        team: toMap(
          ['Payments Team', 'Technical Support', 'Account Support', 'General Support'],
          byTeamRows,
        ),
        review: {
          'Requires Review': awaiting,
          'Manually Corrected': corrected,
          'Auto-Triaged': Math.max(0, total - awaiting - corrected),
        },
      },
      trends: trendRows,
      recent_tickets: recentRows.map((row) => this.mapRow(row)),
    };
  }

  getSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, new Date().toISOString());
  }

  purgeExpiredTickets(): number {
    const days = Number(this.getSetting('data_retention_days') || CONFIG.DATA_RETENTION_DAYS);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const res = this.db.prepare('DELETE FROM tickets WHERE created_at < ?').run(cutoff);
    return Number(res.changes);
  }

  saveTestRun(runType: 'security' | 'evaluation', summary: unknown): void {
    this.db
      .prepare('INSERT INTO test_runs (run_type, summary_json, created_at) VALUES (?, ?, ?)')
      .run(runType, JSON.stringify(summary), new Date().toISOString());
  }

  getLatestTestRun<T = unknown>(runType: 'security' | 'evaluation'): { summary: T; created_at: string } | null {
    const row = this.db
      .prepare('SELECT summary_json, created_at FROM test_runs WHERE run_type = ? ORDER BY id DESC LIMIT 1')
      .get(runType) as { summary_json: string; created_at: string } | undefined;
    if (!row) return null;
    try {
      return { summary: JSON.parse(row.summary_json) as T, created_at: row.created_at };
    } catch {
      return null;
    }
  }

  close(): void {
    this.db.close();
  }
}

export const db = new TicketDatabase();
