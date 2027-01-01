import { TIME_MS } from '@marketmind/types';

export const FUNDING = {
  INTERVAL_MS: 8 * TIME_MS.HOUR,
} as const;

export const INCOME_SYNC = {
  INTERVAL_MS: TIME_MS.HOUR,
  DELAY_AFTER_FILL_MS: TIME_MS.SECOND,
  RETRY_AFTER_FILL_MS: 10 * TIME_MS.SECOND,
  OVERLAP_MS: 10 * TIME_MS.SECOND,
  API_WINDOW_MS: TIME_MS.WEEK,
  MAX_BACKFILL_MS: 180 * TIME_MS.DAY,
  RELINK_WINDOW_MS: 30 * TIME_MS.DAY,
} as const;

export const RATE_LIMITS = {
  LOGIN: { maxAttempts: 5, windowMs: 15 * TIME_MS.MINUTE, blockDurationMs: TIME_MS.HOUR },
  REGISTER: { maxAttempts: 3, windowMs: TIME_MS.HOUR, blockDurationMs: TIME_MS.DAY },
  PASSWORD_RESET: { maxAttempts: 3, windowMs: TIME_MS.HOUR, blockDurationMs: TIME_MS.HOUR },
  EMAIL_VERIFICATION: { maxAttempts: 5, windowMs: TIME_MS.HOUR, blockDurationMs: TIME_MS.HOUR },
  TWO_FACTOR: { maxAttempts: 5, windowMs: 15 * TIME_MS.MINUTE, blockDurationMs: 30 * TIME_MS.MINUTE },
  CLEANUP_INTERVAL_MS: 5 * TIME_MS.MINUTE,
} as const;

export const PENDING_GRACE_PERIOD_MS = 5 * TIME_MS.MINUTE;
