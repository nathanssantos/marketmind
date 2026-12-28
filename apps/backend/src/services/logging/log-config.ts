import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(currentDir, '../../..');

export const LOG_DIR = path.join(process.env['MM_DATA_DIR'] ?? BACKEND_ROOT, 'logs');
export const TRADING_ENGINE_LOG_FILE = path.join(LOG_DIR, 'trading-engine.log');
export const BINANCE_EVENTS_LOG_DIR = path.join(LOG_DIR, 'binance-events');

export const LOG_FILE = {
  BASE_NAME: 'app',
  LEVEL: 'debug',
  MAX_BYTES: 50 * 1024 * 1024, // 50 MB
  RETENTION_DAYS: 30,
  OWNER_ONLY_MODE: 0o600,
} as const;

export const LOG_SANITIZER = {
  REDACTED: '[redacted]',
  MAX_DEPTH: 8,
  MAX_ARRAY_ITEMS: 100,
  MAX_STRING_LENGTH: 8000,
} as const;

export const CONSOLE_LOG = {
  MAX_ERROR_LENGTH: 220,
  MAX_FIELD_LENGTH: 60,
  MAX_FIELDS_LENGTH: 200,
  REPEAT_WINDOWS_MS: [60_000, 300_000, 900_000, 1_800_000],
  FLUSH_INTERVAL_MS: 30_000,
  MAX_TRACKED_MESSAGES: 1000,
} as const;
