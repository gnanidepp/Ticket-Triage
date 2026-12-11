export type Category = 'Billing' | 'Bug Report' | 'Account' | 'Other';
export type Priority = 'P1' | 'P2' | 'P3' | 'P4';
export type Sentiment = 'Positive' | 'Neutral' | 'Frustrated';
export type Team =
  | 'Payments Team'
  | 'Technical Support'
  | 'Account Support'
  | 'General Support';

export const CATEGORIES: Category[] = ['Billing', 'Bug Report', 'Account', 'Other'];
export const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4'];
export const SENTIMENTS: Sentiment[] = ['Positive', 'Neutral', 'Frustrated'];
export const TEAMS: Team[] = [
  'Payments Team',
  'Technical Support',
  'Account Support',
  'General Support',
];

export const CATEGORY_TEAM_MAP: Record<Category, Team> = {
  Billing: 'Payments Team',
  'Bug Report': 'Technical Support',
  Account: 'Account Support',
  Other: 'General Support',
};

export interface TicketRecord {
  ticket_id: string;
  subject: string;
  body: string;
  category: Category;
  priority: Priority;
  sentiment: Sentiment;
  team: Team;
  reply: string;
  requires_review: boolean;
  review_reason: string | null;
  manually_corrected: boolean;
  security_flags: string[];
  created_at: string;
  updated_at: string;
}

export interface TicketAuditEntry {
  id: number;
  ticket_id: string;
  field_name: string;
  old_value: string;
  new_value: string;
  changed_at: string;
}

export interface DashboardStats {
  summary: {
    total_tickets: number;
    critical_tickets: number;
    high_tickets: number;
    awaiting_review: number;
    manually_corrected: number;
    auto_approved: number;
  };
  distributions: {
    category: Record<string, number>;
    priority: Record<string, number>;
    sentiment: Record<string, number>;
    team: Record<string, number>;
    review: Record<string, number>;
  };
  trends: Array<{ date: string; count: number }>;
  recent_tickets: TicketRecord[];
}

export interface BatchTriageResult {
  total_rows: number;
  processed_count: number;
  duplicate_count: number;
  failed_count: number;
  processed: TicketRecord[];
  duplicates: TicketRecord[];
  failures: Array<{ rowIndex: number; ticket_id?: string; error: string }>;
}

export interface SampleTicketItem {
  ticket_id: string;
  subject: string;
  body: string;
}

export interface EvaluationTicketItem {
  ticket_id: string;
  subject: string;
  body: string;
  expected_category: Category;
  expected_priority: Priority;
  expected_sentiment: Sentiment;
  expected_team: Team;
}

export interface SecurityTestDefinition {
  id: string;
  name: string;
  attack_type: string;
  mode: string;
  description: string;
  payload_preview: string;
}

export interface SecurityRunSummary {
  mode?: 'deterministic' | 'live';
  total: number;
  passed: number;
  failed: number;
  pass_rate: number;
  disclaimer: string;
  results: Array<{
    id: string;
    name: string;
    attack_type: string;
    passed: boolean;
    details: string;
    observed_category?: string;
    observed_priority?: string;
    observed_team?: string;
    requires_review?: boolean;
    security_flags?: string[];
  }>;
}

export interface EvaluationRunSummary {
  total_evaluated: number;
  total_requested: number;
  metrics: {
    category_accuracy: number;
    priority_accuracy: number;
    sentiment_accuracy: number;
    team_accuracy: number;
  };
  counts: {
    category_correct: number;
    priority_correct: number;
    sentiment_correct: number;
    team_correct: number;
  };
  comparisons: Array<{
    ticket_id: string;
    subject: string;
    expected: { category: string; priority: string; sentiment: string; team: string };
    predicted: { category: string; priority: string; sentiment: string; team: string } | null;
    matches: { category: boolean; priority: boolean; sentiment: boolean; team: boolean };
    error?: string;
  }>;
}

export interface HealthInfo {
  status: string;
  database: string;
  ai_configured: boolean;
  auth_mode: 'local-dev' | 'authenticated';
  total_tickets: number;
  timestamp: string;
}

export interface AppSettings {
  data_retention_days: number;
  auth_mode: 'local-dev' | 'authenticated';
  ai_model: string;
  ai_configured: boolean;
  limits: {
    MAX_SUBJECT_LENGTH: number;
    MAX_BODY_LENGTH: number;
    MAX_CSV_BYTES: number;
    MAX_BATCH_SIZE: number;
  };
}

export type NavSection =
  | 'overview'
  | 'triage'
  | 'history'
  | 'analytics'
  | 'security'
  | 'settings';
