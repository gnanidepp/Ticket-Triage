import path from 'path';

export const CONFIG = {
  PORT: Number(process.env.PORT || 3000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_PATH: process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'tickets.db'),
  AUTH_MODE: (process.env.AUTH_MODE || 'local-dev') as 'local-dev' | 'authenticated',
  ADMIN_PASSCODE: process.env.ADMIN_PASSCODE || '',
  DATA_RETENTION_DAYS: Math.max(1, Number(process.env.DATA_RETENTION_DAYS || 90)),
  ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  GEMINI_MODEL: 'gemini-4-hydrogen',
  LIMITS: {
    MAX_TICKET_ID_LENGTH: 64,
    MAX_SUBJECT_LENGTH: 200,
    MAX_BODY_LENGTH: 2000,
    MAX_REPLY_LENGTH: 1500,
    MAX_REVIEW_REASON_LENGTH: 300,
    MAX_CSV_BYTES: 5 * 1024 * 1024, // 5 MB
    MAX_BATCH_SIZE: 100,
    MAX_JSON_BODY_BYTES: '6mb',
  },
} as const;

export function hasGeminiApiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}
