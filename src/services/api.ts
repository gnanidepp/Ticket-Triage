import type {
  AppSettings,
  BatchTriageResult,
  DashboardStats,
  EvaluationRunSummary,
  EvaluationTicketItem,
  HealthInfo,
  SampleTicketItem,
  SecurityRunSummary,
  SecurityTestDefinition,
  TicketAuditEntry,
  TicketRecord,
} from '../types.ts';

let authTokenMemory: string | null = null;

export function setAuthToken(token: string | null): void {
  authTokenMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenMemory;
}

function formatHttpStatus(response: Response): string {
  return `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
}

function summarizeNonJsonBody(text: string, contentType: string): string {
  const trimmed = text.trim();
  if (!trimmed) return 'Empty response body.';

  const looksHtml =
    contentType.toLowerCase().includes('text/html') ||
    /^<!doctype\s+html|^<html/i.test(trimmed);

  if (looksHtml) {
    const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(trimmed);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';
    const stripped = trimmed
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const snippet = (title && stripped && !stripped.toLowerCase().startsWith(title.toLowerCase()))
      ? `${title} — ${stripped}`
      : stripped || title;
    const truncated = snippet.length > 180 ? `${snippet.slice(0, 177)}...` : snippet;
    return truncated || 'Received an HTML error or proxy page instead of JSON.';
  }

  const normalized = trimmed.replace(/\s+/g, ' ');
  return normalized.length > 180 ? `${normalized.slice(0, 177)}...` : normalized;
}

function extractJsonErrorMessage(data: unknown, response: Response): string {
  if (data && typeof data === 'object') {
    const errObj = data as {
      error?: string;
      detail?: string;
      details?: Array<{ field?: string; message?: string }>;
    };
    const detailText =
      errObj.details
        ?.map((d) => [d.field, d.message].filter(Boolean).join(': '))
        .filter(Boolean)
        .join(' ') || '';
    if (detailText) return detailText;
    if (typeof errObj.error === 'string' && errObj.error.trim()) return errObj.error;
    if (typeof errObj.detail === 'string' && errObj.detail.trim()) return errObj.detail;
  }
  return `Request failed (${formatHttpStatus(response)}).`;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authTokenMemory) {
    headers.set('Authorization', `Bearer ${authTokenMemory}`);
  }

  const response = await fetch(url, { ...options, headers });
  const contentType = (response.headers.get('content-type') || '').trim();
  const lowerContentType = contentType.toLowerCase();
  const isJsonContentType =
    lowerContentType.includes('application/json') || lowerContentType.includes('+json');
  const text = await response.text();
  const trimmed = text.trim();

  let data: unknown = {};
  let parsedAsJson = !trimmed;

  if (trimmed && (isJsonContentType || trimmed.startsWith('{') || trimmed.startsWith('['))) {
    try {
      data = JSON.parse(trimmed);
      parsedAsJson = true;
    } catch {
      parsedAsJson = false;
    }
  }

  if (!response.ok) {
    if (parsedAsJson && trimmed) {
      throw new Error(extractJsonErrorMessage(data, response));
    }
    const statusText = formatHttpStatus(response);
    const typeLabel = contentType || 'unknown content-type';
    const summary = summarizeNonJsonBody(text, contentType);
    throw new Error(`API error (${statusText}, ${typeLabel}): ${summary}`);
  }

  if (!parsedAsJson) {
    const statusText = formatHttpStatus(response);
    const typeLabel = contentType || 'unknown content-type';
    const summary = summarizeNonJsonBody(text, contentType);
    throw new Error(
      `API returned non-JSON response (${statusText}, ${typeLabel}): ${summary}`,
    );
  }

  return data as T;
}

export const api = {
  health: () => apiFetch<HealthInfo>('/api/health'),

  login: (passcode: string) =>
    apiFetch<{ auth_mode: string; authenticated: boolean; token: string | null }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  triageSingle: async (payload: { ticket_id?: string; subject: string; body: string }) => {
    const data = await apiFetch<{ ticket?: TicketRecord; duplicate?: boolean; retried?: boolean }>(
      '/api/triage',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    if (!data?.ticket?.ticket_id) {
      throw new Error('Triage response did not include a valid ticket record.');
    }
    return {
      ticket: data.ticket,
      duplicate: Boolean(data.duplicate),
      retried: Boolean(data.retried),
    };
  },

  triageBatch: (
    csv_text: string,
    column_mapping?: { ticket_id?: string; subject?: string; body?: string },
  ) =>
    apiFetch<BatchTriageResult>('/api/triage/batch', {
      method: 'POST',
      body: JSON.stringify({ csv_text, column_mapping }),
    }),

  triageBatchStream: async (
    csv_text: string,
    column_mapping: { ticket_id?: string; subject?: string; body?: string } | undefined,
    onProgress: (progress: { completed: number; total: number }) => void,
  ): Promise<BatchTriageResult> => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (authTokenMemory) {
      headers.set('Authorization', `Bearer ${authTokenMemory}`);
    }
    const response = await fetch('/api/triage/batch/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify({ csv_text, column_mapping }),
    });

    if (!response.ok) {
      const contentType = (response.headers.get('content-type') || '').trim();
      const text = await response.text().catch(() => '');
      if (text.trim()) {
        try {
          const parsed = JSON.parse(text);
          throw new Error(extractJsonErrorMessage(parsed, response));
        } catch (err) {
          if (err instanceof Error && !err.message.includes('JSON')) {
            throw err;
          }
        }
      }
      const statusText = formatHttpStatus(response);
      const typeLabel = contentType || 'unknown content-type';
      const summary = summarizeNonJsonBody(text, contentType);
      throw new Error(`Batch request failed (${statusText}, ${typeLabel}): ${summary}`);
    }

    const streamContentType = (response.headers.get('content-type') || '').trim().toLowerCase();
    if (streamContentType.includes('text/html')) {
      const htmlText = await response.text().catch(() => '');
      const summary = summarizeNonJsonBody(htmlText, streamContentType);
      throw new Error(
        `Batch API returned HTML instead of NDJSON (${formatHttpStatus(response)}, ${streamContentType}): ${summary}`,
      );
    }

    if (!response.body) {
      throw new Error('Streaming response not supported by browser.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalSummary: BatchTriageResult | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const evt = JSON.parse(line) as {
          type: string;
          completed?: number;
          total?: number;
          summary?: BatchTriageResult;
          error?: string;
        };
        if (evt.type === 'start' || evt.type === 'item') {
          onProgress({ completed: evt.completed ?? 0, total: evt.total ?? 0 });
        } else if (evt.type === 'complete' && evt.summary) {
          finalSummary = evt.summary;
        } else if (evt.type === 'error') {
          throw new Error(evt.error || 'Batch triage failed.');
        }
      }
    }

    if (!finalSummary) {
      throw new Error('Batch stream ended without completion summary.');
    }
    return finalSummary;
  },

  listTickets: (filters: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v && v !== 'All') params.set(k, v);
    });
    const qs = params.toString();
    return apiFetch<{ tickets: TicketRecord[]; total: number }>(`/api/tickets${qs ? `?${qs}` : ''}`);
  },

  getTicket: (ticketId: string) =>
    apiFetch<{ ticket: TicketRecord }>(`/api/tickets/${encodeURIComponent(ticketId)}`),

  getTicketAuditLog: (ticketId: string) =>
    apiFetch<{ ticket_id: string; entries: TicketAuditEntry[] }>(
      `/api/tickets/${encodeURIComponent(ticketId)}/audit`,
    ),

  downloadCsvAuthenticated: async (url: string, filename: string): Promise<void> => {
    const headers = new Headers();
    if (authTokenMemory) {
      headers.set('Authorization', `Bearer ${authTokenMemory}`);
    }
    const response = await fetch(url, { headers });
    if (!response.ok) {
      const contentType = (response.headers.get('content-type') || '').trim();
      const text = await response.text().catch(() => '');
      if (text.trim().startsWith('{')) {
        try {
          throw new Error(extractJsonErrorMessage(JSON.parse(text), response));
        } catch (err) {
          if (err instanceof Error && !err.message.includes('JSON')) {
            throw err;
          }
        }
      }
      const summary = summarizeNonJsonBody(text, contentType);
      throw new Error(`Export failed (${formatHttpStatus(response)}): ${summary}`);
    }
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);
  },

  updateTicket: (
    ticketId: string,
    payload: Partial<{
      category: string;
      priority: string;
      sentiment: string;
      team: string;
      reply: string;
      requires_review: boolean;
      review_reason: string | null;
    }>,
  ) =>
    apiFetch<{ ticket: TicketRecord }>(`/api/tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getDashboard: (filters: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v && v !== 'All') params.set(k, v);
    });
    const qs = params.toString();
    return apiFetch<DashboardStats>(`/api/dashboard${qs ? `?${qs}` : ''}`);
  },

  getSampleDataset: () =>
    apiFetch<{ dataset: string; count: number; tickets: SampleTicketItem[] }>('/api/datasets/sample'),

  getEvaluationDataset: () =>
    apiFetch<{ dataset: string; count: number; tickets: EvaluationTicketItem[] }>(
      '/api/datasets/evaluation',
    ),

  getSecurityTests: () =>
    apiFetch<{
      tests: SecurityTestDefinition[];
      latest_run: { summary: SecurityRunSummary; created_at: string } | null;
    }>('/api/security/tests'),

  runSecurityTests: (mode: 'deterministic' | 'live' = 'deterministic') =>
    apiFetch<{ summary: SecurityRunSummary; created_at: string }>('/api/security/run', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  getLatestEvaluation: () =>
    apiFetch<{
      dataset_size: number;
      latest_run: { summary: EvaluationRunSummary; created_at: string } | null;
    }>('/api/evaluation/latest'),

  runEvaluation: (sample_limit = 20) =>
    apiFetch<{ summary: EvaluationRunSummary; created_at: string }>('/api/evaluation/run', {
      method: 'POST',
      body: JSON.stringify({ sample_limit }),
    }),

  getSettings: () => apiFetch<AppSettings>('/api/settings'),

  updateSettings: (payload: { data_retention_days: number }) =>
    apiFetch<{ data_retention_days: number; auth_mode: string }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  purgeExpired: () =>
    apiFetch<{ purged_count: number }>('/api/settings/purge', { method: 'POST' }),
};
