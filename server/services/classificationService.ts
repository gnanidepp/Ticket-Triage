import crypto from 'crypto';
import { db, TicketDatabase } from '../database.ts';
import { CATEGORY_TO_TEAM, type TicketInput, type TicketRecord } from '../schemas.ts';
import { analyzeTicketWithGemini, GeminiConfigError, GeminiUpstreamError } from './geminiService.ts';
import {
  computeTicketHash,
  parseAndValidateTicketCsv,
  sanitizePlainText,
} from './securityService.ts';

export type TriageAnalyzer = typeof analyzeTicketWithGemini;

export interface SingleTriageResponse {
  ticket: TicketRecord;
  duplicate: boolean;
  retried: boolean;
}

export class ClassificationService {
  private database: TicketDatabase;
  private analyzer: TriageAnalyzer;
  private inFlightByHash = new Map<string, Promise<SingleTriageResponse>>();

  constructor(database: TicketDatabase = db, analyzer: TriageAnalyzer = analyzeTicketWithGemini) {
    this.database = database;
    this.analyzer = analyzer;
  }

  private generateTicketId(): string {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const stamp = Date.now().toString(36).toUpperCase().slice(-4);
    return `TKT-${stamp}-${suffix}`;
  }

  async triageSingleTicket(
    rawInput: TicketInput,
    options: { allowDuplicate?: boolean } = {},
  ): Promise<SingleTriageResponse> {
    const cleanSubject = sanitizePlainText(rawInput.subject);
    const cleanBody = sanitizePlainText(rawInput.body);
    const ticketId = rawInput.ticket_id?.trim() || this.generateTicketId();
    const contentHash = computeTicketHash(cleanSubject, cleanBody);

    // Check explicit ticket_id collision
    const existingById = this.database.getTicketById(ticketId);
    if (existingById) {
      return {
        ticket: existingById,
        duplicate: true,
        retried: false,
      };
    }

    // Check duplicate content submission unless explicitly bypassed
    if (!options.allowDuplicate) {
      const existingByHash = this.database.findByContentHash(contentHash);
      if (existingByHash) {
        return {
          ticket: existingByHash,
          duplicate: true,
          retried: false,
        };
      }

      const existingFlight = this.inFlightByHash.get(contentHash);
      if (existingFlight) {
        const res = await existingFlight;
        return {
          ticket: res.ticket,
          duplicate: true,
          retried: false,
        };
      }
    }

    const workPromise = (async (): Promise<SingleTriageResponse> => {
      const analysis = await this.analyzer({
        ticket_id: ticketId,
        subject: cleanSubject,
        body: cleanBody,
      });

      const saved = this.database.insertTicket({
        ticket_id: ticketId,
        subject: cleanSubject,
        body: cleanBody,
        category: analysis.result.category,
        priority: analysis.result.priority,
        sentiment: analysis.result.sentiment,
        team: CATEGORY_TO_TEAM[analysis.result.category],
        reply: analysis.result.reply,
        requires_review: analysis.result.requires_review,
        review_reason: analysis.result.review_reason,
        manually_corrected: false,
        security_flags: analysis.securityFlags,
        content_hash: contentHash,
      });

      return {
        ticket: saved,
        duplicate: false,
        retried: analysis.retried,
      };
    })();

    if (!options.allowDuplicate) {
      this.inFlightByHash.set(contentHash, workPromise);
    }

    try {
      return await workPromise;
    } finally {
      if (!options.allowDuplicate) {
        this.inFlightByHash.delete(contentHash);
      }
    }
  }

  async triageCsvBatch(
    csvText: string,
    columnMapping?: { ticket_id?: string; subject?: string; body?: string },
    onProgress?: (event: {
      type: 'start' | 'item';
      completed: number;
      total: number;
      ticket?: TicketRecord;
      duplicate?: boolean;
      failure?: { rowIndex: number; ticket_id?: string; error: string };
    }) => void,
  ) {
    const parsed = parseAndValidateTicketCsv(csvText, columnMapping);

    const processed: TicketRecord[] = [];
    const duplicates: TicketRecord[] = [];
    const failures: Array<{ rowIndex: number; ticket_id?: string; error: string }> = [
      ...parsed.rowErrors,
    ];

    const totalValid = parsed.validRows.length;
    onProgress?.({ type: 'start', completed: 0, total: totalValid });

    let nonRetryableAbortError: string | null = null;

    for (let i = 0; i < parsed.validRows.length; i++) {
      const row = parsed.validRows[i];

      // Always resolve cached/duplicate rows locally without spending Gemini quota
      const cleanSubject = sanitizePlainText(row.ticket.subject);
      const cleanBody = sanitizePlainText(row.ticket.body);
      const contentHash = computeTicketHash(cleanSubject, cleanBody);
      const cached =
        (row.ticket.ticket_id ? this.database.getTicketById(row.ticket.ticket_id.trim()) : null) ??
        this.database.findByContentHash(contentHash);

      if (cached) {
        duplicates.push(cached);
        onProgress?.({
          type: 'item',
          completed: i + 1,
          total: totalValid,
          ticket: cached,
          duplicate: true,
        });
        continue;
      }

      if (nonRetryableAbortError) {
        const failure = {
          rowIndex: row.rowIndex,
          ticket_id: row.ticket.ticket_id,
          error: nonRetryableAbortError,
        };
        failures.push(failure);
        onProgress?.({
          type: 'item',
          completed: i + 1,
          total: totalValid,
          failure,
        });
        continue;
      }

      if (processed.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }

      try {
        const outcome = await this.triageSingleTicket(row.ticket);
        if (outcome.duplicate) {
          duplicates.push(outcome.ticket);
        } else {
          processed.push(outcome.ticket);
        }
        onProgress?.({
          type: 'item',
          completed: i + 1,
          total: totalValid,
          ticket: outcome.ticket,
          duplicate: outcome.duplicate,
        });
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to process ticket';
        if (
          err instanceof GeminiConfigError ||
          (err instanceof GeminiUpstreamError && !err.retryable)
        ) {
          nonRetryableAbortError = errorMessage;
        }
        const failure = {
          rowIndex: row.rowIndex,
          ticket_id: row.ticket.ticket_id,
          error: errorMessage,
        };
        failures.push(failure);
        onProgress?.({
          type: 'item',
          completed: i + 1,
          total: totalValid,
          failure,
        });
      }
    }

    return {
      total_rows: parsed.validRows.length + parsed.rowErrors.length,
      processed_count: processed.length,
      duplicate_count: duplicates.length,
      failed_count: failures.length,
      processed,
      duplicates,
      failures,
    };
  }
}

export const classificationService = new ClassificationService();
