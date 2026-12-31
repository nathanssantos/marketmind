import fs from 'fs';
import path from 'path';
import pino from 'pino';
import { BINANCE_EVENTS_LOG_DIR as LOG_DIR } from '../../logging/log-config';
import { sanitizeLogFields } from '../../logging/sanitize';

const isTest = process.env['NODE_ENV'] === 'test' || process.env['VITEST'] === 'true';

const ensureLogDir = (): void => {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
};

const todayFilename = (): string => {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return path.join(LOG_DIR, `${y}-${m}-${day}.log`);
};

let cachedLogger: pino.Logger | null = null;
let cachedFile: string | null = null;

const getLogger = (): pino.Logger => {
  if (isTest) {
    cachedLogger ??= pino({ level: 'silent' });
    return cachedLogger;
  }
  const file = todayFilename();
  if (cachedLogger && cachedFile === file) return cachedLogger;
  ensureLogDir();
  cachedFile = file;
  cachedLogger = pino(
    {
      level: 'trace',
      base: undefined,
      formatters: {
        level: (label) => ({ level: label }),
        log: sanitizeLogFields,
      },
    },
    pino.destination({
      dest: file,
      sync: false,
      mkdir: true,
    }),
  );
  return cachedLogger;
};

const MAX_RAW_LENGTH = 2000;

const truncateRaw = (payload: unknown): unknown => {
  try {
    const s = JSON.stringify(payload);
    if (s.length <= MAX_RAW_LENGTH) return payload;
    return `${s.slice(0, MAX_RAW_LENGTH)}... [truncated, ${s.length} chars]`;
  } catch {
    return '[unserializable]';
  }
};

export const logBinanceEvent = (
  walletId: string,
  ws: string,
  raw: unknown,
): void => {
  const eventType = (raw as { e?: string } | null)?.e ?? 'unknown';
  getLogger().info(
    {
      kind: 'ws-event',
      walletId,
      ws,
      eventType,
      raw: truncateRaw(raw),
    },
    'binance-event',
  );
};

export interface HandlerLogPayload {
  handler: string;
  walletId: string;
  executionId?: string;
  orderId?: string | number;
  action: string;
  latencyMs?: number;
  extra?: Record<string, unknown>;
}

export const logHandlerAction = (payload: HandlerLogPayload): void => {
  getLogger().info({ kind: 'handler', ...payload }, 'binance-handler');
};

export const logHandlerError = (
  handler: string,
  walletId: string,
  error: unknown,
  extra?: Record<string, unknown>,
): void => {
  const message = error instanceof Error ? error.message : String(error);
  getLogger().error(
    { kind: 'handler-error', handler, walletId, error: message, extra },
    'binance-handler-error',
  );
};
