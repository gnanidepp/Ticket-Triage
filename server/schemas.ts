import { z } from 'zod';
import { CONFIG } from './config.ts';

export const CategoryEnum = z.enum(['Billing', 'Bug Report', 'Account', 'Other']);
export type Category = z.infer<typeof CategoryEnum>;

export const PriorityEnum = z.enum(['P1', 'P2', 'P3', 'P4']);
export type Priority = z.infer<typeof PriorityEnum>;

export const SentimentEnum = z.enum(['Positive', 'Neutral', 'Frustrated']);
export type Sentiment = z.infer<typeof SentimentEnum>;

export const TeamEnum = z.enum([
  'Payments Team',
  'Technical Support',
  'Account Support',
  'General Support',
]);
export type Team = z.infer<typeof TeamEnum>;

export const CATEGORY_TO_TEAM: Record<Category, Team> = {
  Billing: 'Payments Team',
  'Bug Report': 'Technical Support',
  Account: 'Account Support',
  Other: 'General Support',
};

export const TicketInputSchema = z
  .object({
    ticket_id: z
      .string()
      .trim()
      .min(1)
      .max(CONFIG.LIMITS.MAX_TICKET_ID_LENGTH)
      .regex(/^[a-zA-Z0-9_-]+$/, 'ticket_id may only contain letters, numbers, hyphens, and underscores')
      .optional(),
    subject: z
      .string({ error: 'Subject must be a non-empty string' })
      .trim()
      .min(1, 'Subject cannot be empty')
      .max(CONFIG.LIMITS.MAX_SUBJECT_LENGTH, `Subject cannot exceed ${CONFIG.LIMITS.MAX_SUBJECT_LENGTH} characters`),
    body: z
      .string({ error: 'Message body must be a non-empty string' })
      .trim()
      .min(1, 'Message body cannot be empty')
      .max(CONFIG.LIMITS.MAX_BODY_LENGTH, `Message body cannot exceed ${CONFIG.LIMITS.MAX_BODY_LENGTH} characters`),
  })
  .strict();

export type TicketInput = z.infer<typeof TicketInputSchema>;

export const ModelTriageOutputSchema = z
  .object({
    category: CategoryEnum,
    priority: PriorityEnum,
    sentiment: SentimentEnum,
    team: TeamEnum,
    reply: z.string().trim().min(10).max(CONFIG.LIMITS.MAX_REPLY_LENGTH),
    requires_review: z.boolean(),
    review_reason: z.string().trim().max(CONFIG.LIMITS.MAX_REVIEW_REASON_LENGTH).nullable(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const expectedTeam = CATEGORY_TO_TEAM[val.category];
    if (val.team !== expectedTeam) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team'],
        message: `Team "${val.team}" does not match category "${val.category}" (expected "${expectedTeam}")`,
      });
    }
  });

export type ModelTriageOutput = z.infer<typeof ModelTriageOutputSchema>;

export const TicketUpdateSchema = z
  .object({
    category: CategoryEnum.optional(),
    priority: PriorityEnum.optional(),
    sentiment: SentimentEnum.optional(),
    team: TeamEnum.optional(),
    reply: z.string().trim().min(1).max(CONFIG.LIMITS.MAX_REPLY_LENGTH).optional(),
    requires_review: z.boolean().optional(),
    review_reason: z.string().trim().max(CONFIG.LIMITS.MAX_REVIEW_REASON_LENGTH).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type TicketUpdateInput = z.infer<typeof TicketUpdateSchema>;

export const SettingsUpdateSchema = z
  .object({
    data_retention_days: z.number().int().min(1).max(3650).optional(),
  })
  .strict();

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
