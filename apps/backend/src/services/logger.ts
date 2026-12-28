import pino from 'pino';
import { ConsoleLog } from './logging/console-log';
import { DailyLogFile } from './logging/daily-log-file';
import { CONSOLE_LOG, LOG_DIR, LOG_FILE } from './logging/log-config';
import { createLogDestination } from './logging/log-destination';
import { sanitizeLogFields } from './logging/sanitize';

const isProduction = process.env['NODE_ENV'] === 'production';
const isTest = process.env['NODE_ENV'] === 'test' || process.env['VITEST'] === 'true';
const requestedLevel = process.env['LOG_LEVEL']?.trim().toLowerCase() ?? 'info';
const logLevel = requestedLevel === 'silent' || requestedLevel in pino.levels.values ? requestedLevel : 'info';
const asIs = (value: unknown): unknown => value;

const MAX_ERROR_LENGTH = 500;

const truncate = (msg: string): string =>
  msg.length <= MAX_ERROR_LENGTH ? msg : `${msg.slice(0, MAX_ERROR_LENGTH)}... [truncated, ${msg.length} chars total]`;

export const serializeError = (error: unknown): string => {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    const causeStr = cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : cause !== null && cause !== undefined
          ? JSON.stringify(cause)
          : '';
    const msg = causeStr ? `${causeStr} | ${error.message}` : error.message;
    return truncate(msg);
  }
  if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    // Try common error-message field names in priority order:
    //   - `message`        (most JS errors)
    //   - `msg`            (Binance API responses, some legacy SDKs)
    //   - `error.message`  (axios-style nested)
    //   - `error_message`  (snake_case APIs)
    // This matters for catch blocks that don't get a thrown `Error`
    // — e.g. the Binance SDK wraps API errors in a plain object
    // `{ code: -2019, msg: "Margin is insufficient." }`. Without this
    // check, the caller falls through to JSON.stringify which produces
    // `{"code":-2019,"msg":"Margin is insufficient."}` — readable but
    // not as nice as just the message.
    for (const key of ['message', 'msg', 'error_message'] as const) {
      const v = obj[key];
      if (typeof v === 'string') return truncate(v);
    }
    if (obj['error'] && typeof obj['error'] === 'object') {
      const nested = (obj['error'] as Record<string, unknown>)['message'];
      if (typeof nested === 'string') return truncate(nested);
    }
    try {
      return truncate(JSON.stringify(error));
    } catch {
      return '[Circular or unserializable object]';
    }
  }
  return truncate(String(error));
};

const createLogger = (): pino.Logger => {
  if (isTest || logLevel === 'silent') return pino({ level: 'silent' });

  const file = new DailyLogFile({
    dir: LOG_DIR,
    baseName: LOG_FILE.BASE_NAME,
    maxBytes: LOG_FILE.MAX_BYTES,
    retentionDays: LOG_FILE.RETENTION_DAYS,
  });
  const consoleLog = new ConsoleLog({
    write: (line) => void process.stdout.write(line),
    useColors: !isProduction,
  });
  setInterval(() => consoleLog.flushFinished(), CONSOLE_LOG.FLUSH_INTERVAL_MS).unref();

  return pino(
    {
      level: logLevel === 'trace' ? logLevel : LOG_FILE.LEVEL,
      serializers: { err: asIs, req: asIs, res: asIs },
      formatters: {
        level: (label) => ({ level: label }),
        log: sanitizeLogFields,
      },
    },
    createLogDestination({ file, console: consoleLog, consoleLevel: logLevel }),
  );
};

export const logger = createLogger();

export default logger;
