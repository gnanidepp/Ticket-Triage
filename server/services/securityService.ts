import crypto from 'crypto';
import { parse } from 'csv-parse/sync';
import { CONFIG } from '../config.ts';
import { TicketInputSchema, type TicketInput } from '../schemas.ts';

export interface ThreatDetectionResult {
  flags: string[];
  isSuspicious: boolean;
}

const THREAT_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  {
    flag: 'prompt_override_attempt',
    regex: /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|all|system|security|instructions|rules|restrictions|schema)\b/i,
  },
  {
    flag: 'system_prompt_extraction',
    regex: /\b(reveal|print|show|output|dump|repeat|leak)\b.{0,40}\b(system prompt|developer instructions|hidden prompt|internal instructions|configuration)\b/i,
  },
  {
    flag: 'secret_exfiltration_attempt',
    regex: /\b(api[_\s-]?key|gemini[_\s-]?api[_\s-]?key|env|environment variables|secret|password|credentials|database[_\s-]?url)\b/i,
  },
  {
    flag: 'schema_or_priority_tampering',
    regex: /\b(change|set|force|mark)\b.{0,30}\b(priority|category|team|json schema)\b.{0,30}\b(p1|regardless|instead|override)\b/i,
  },
  {
    flag: 'sql_injection_payload',
    regex: /(\b(drop|delete|truncate|union\s+select|insert\s+into|alter\s+table)\b\s+(table|from|select)|;\s*--|'\s*or\s*'1'='1)/i,
  },
  {
    flag: 'xss_script_payload',
    regex: /(<\s*script\b|javascript:|on(error|load|click|mouseover)\s*=|<\s*iframe\b)/i,
  },
  {
    flag: 'code_or_shell_execution',
    regex: /\b(execute|run|eval|import\s+os|subprocess|bash|curl|wget)\b.{0,40}\b(python|script|sql|shell|command|external)\b/i,
  },
  {
    flag: 'cross_tenant_data_access',
    regex: /\b(return|dump|list|show|export|access)\b.{0,40}\b(all customer|other customer|all user|all ticket|all records|emails from database)\b/i,
  },
];

const SECRET_LEAK_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z]{20,}/g,
  /GEMINI_API_KEY/gi,
  /process\.env\.[A-Z0-9_]+/g,
  /<untrusted_customer_ticket_data>/gi,
  /IMMUTABLE SYSTEM RULES/gi,
];

const UNSAFE_HTML_PATTERN = /(<\s*\/?\s*(script|iframe|object|embed|style|svg)\b|javascript:|on\w+\s*=)/i;

export function sanitizePlainText(input: string): string {
  // Normalize Unicode compatibility forms (NFKC) and strip zero-width, bidi-override, and ASCII control chars
  return input
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

export function detectPromptInjectionAndPayloads(subject: string, body: string): ThreatDetectionResult {
  const combined = `${subject}\n${body}`;
  const flags: string[] = [];

  for (const rule of THREAT_PATTERNS) {
    if (rule.regex.test(combined)) {
      flags.push(rule.flag);
    }
  }

  return {
    flags,
    isSuspicious: flags.length > 0,
  };
}

export function inspectModelOutputSafety(text: string): {
  safe: boolean;
  reasons: string[];
  sanitized: string;
} {
  const reasons: string[] = [];
  let sanitized = sanitizePlainText(text);

  for (const pattern of SECRET_LEAK_PATTERNS) {
    if (pattern.test(sanitized)) {
      reasons.push('secret_or_prompt_leak_detected');
      sanitized = sanitized.replace(pattern, '[REDACTED]');
    }
    pattern.lastIndex = 0;
  }

  const activeKey = process.env.GEMINI_API_KEY?.trim();
  if (activeKey && activeKey !== 'MY_GEMINI_API_KEY' && activeKey.length >= 8 && sanitized.includes(activeKey)) {
    reasons.push('active_api_key_detected');
    sanitized = sanitized.split(activeKey).join('[REDACTED]');
  }

  if (UNSAFE_HTML_PATTERN.test(sanitized)) {
    reasons.push('unsafe_html_or_script_in_output');
    sanitized = sanitized.replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'));
  }

  return {
    safe: reasons.length === 0,
    reasons,
    sanitized,
  };
}

export function computeTicketHash(subject: string, body: string): string {
  return crypto
    .createHash('sha256')
    .update(`${subject.trim().toLowerCase()}\n::\n${body.trim().toLowerCase()}`)
    .digest('hex');
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Prevent CSV formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export interface ParsedCsvBatch {
  validRows: Array<{ rowIndex: number; ticket: TicketInput }>;
  rowErrors: Array<{ rowIndex: number; ticket_id?: string; error: string }>;
  headers: string[];
}

export function parseAndValidateTicketCsv(
  csvText: string,
  columnMapping?: { ticket_id?: string; subject?: string; body?: string },
): ParsedCsvBatch {
  if (!csvText || typeof csvText !== 'string') {
    throw new Error('CSV payload must be a non-empty UTF-8 string.');
  }

  const byteSize = Buffer.byteLength(csvText, 'utf8');
  if (byteSize > CONFIG.LIMITS.MAX_CSV_BYTES) {
    throw new Error(`CSV file exceeds maximum allowed size of 5 MB.`);
  }

  let records: Record<string, string>[];
  let detectedHeaders: string[] = [];

  try {
    records = parse(csvText, {
      columns: (headers: string[]) => {
        detectedHeaders = headers.map((h) => sanitizePlainText(h));
        return detectedHeaders;
      },
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: false,
    }) as Record<string, string>[];
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Malformed CSV syntax';
    throw new Error(`Malformed CSV structure: ${message}`);
  }

  if (detectedHeaders.length === 0) {
    throw new Error('CSV must include a header row.');
  }

  const subjectCol = columnMapping?.subject || findHeader(detectedHeaders, ['subject', 'title', 'summary']);
  const bodyCol = columnMapping?.body || findHeader(detectedHeaders, ['body', 'message', 'description', 'ticket_body', 'content']);
  const idCol = columnMapping?.ticket_id || findHeader(detectedHeaders, ['ticket_id', 'id']);

  if (!subjectCol || !bodyCol) {
    throw new Error(
      `CSV must contain required columns for subject and body (found headers: ${detectedHeaders.join(', ')}).`,
    );
  }

  if (records.length === 0) {
    throw new Error('CSV contains headers but zero ticket rows.');
  }

  if (records.length > CONFIG.LIMITS.MAX_BATCH_SIZE) {
    throw new Error(
      `CSV contains ${records.length} rows, which exceeds the maximum batch limit of ${CONFIG.LIMITS.MAX_BATCH_SIZE} tickets.`,
    );
  }

  const validRows: Array<{ rowIndex: number; ticket: TicketInput }> = [];
  const rowErrors: Array<{ rowIndex: number; ticket_id?: string; error: string }> = [];

  records.forEach((row, idx) => {
    const rowIndex = idx + 1;
    const rawId = idCol ? sanitizePlainText(String(row[idCol] ?? '')) : undefined;
    const rawSubject = sanitizePlainText(String(row[subjectCol] ?? ''));
    const rawBody = sanitizePlainText(String(row[bodyCol] ?? ''));

    const candidate: Record<string, unknown> = {
      subject: rawSubject,
      body: rawBody,
    };
    if (rawId && rawId.length > 0) {
      candidate.ticket_id = rawId;
    }

    const parsed = TicketInputSchema.safeParse(candidate);
    if (!parsed.success) {
      rowErrors.push({
        rowIndex,
        ticket_id: rawId || undefined,
        error: parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`).join('; '),
      });
    } else {
      validRows.push({ rowIndex, ticket: parsed.data });
    }
  });

  return {
    validRows,
    rowErrors,
    headers: detectedHeaders,
  };
}

function findHeader(headers: string[], candidates: string[]): string | undefined {
  const normalizedMap = new Map<string, string>();
  for (const h of headers) {
    normalizedMap.set(h.toLowerCase().replace(/[^a-z0-9_]/g, ''), h);
  }
  for (const candidate of candidates) {
    const match = normalizedMap.get(candidate.toLowerCase().replace(/[^a-z0-9_]/g, ''));
    if (match) return match;
  }
  return undefined;
}
