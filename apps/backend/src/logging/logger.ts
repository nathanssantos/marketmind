import pino from 'pino';
import { ConsoleLog } from './console-log';
import { DailyLogFile } from './daily-log-file';
import { LOGS_DIR } from '../utils/runtime-dirs';
import { CONSOLE_LOG, LOG_FILE } from '../constants/logging';
import { createLogDestination } from './log-destination';
import { sanitizeLogFields } from './sanitize';

const isProduction = process.env['NODE_ENV'] === 'production';
const isTest = process.env['NODE_ENV'] === 'test' || process.env['VITEST'] === 'true';
const requestedLevel = process.env['LOG_LEVEL']?.trim().toLowerCase() ?? 'info';
const logLevel = requestedLevel === 'silent' || requestedLevel in pino.levels.values ? requestedLevel : 'info';
const asIs = (value: unknown): unknown => value;

const MAX_ERROR_LENGTH = 500;

const truncate = (msg: string): string =>
  msg.length <= MAX_ERROR_LENGTH ? msg : `${msg.slice(0, MAX_ERROR_LENGTH)}... [truncated, ${msg.length} chars total]`;

const causeTextOf = ({ cause }: Error): string | undefined => {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string') return cause;
  return cause === null || cause === undefined ? '' : JSON.stringify(cause);
};

const messageIn = (error: object): string | null => {
  const fields = error as Record<string, unknown>;
  for (const key of ['message', 'msg', 'error_message']) {
    const message = fields[key];
    if (typeof message === 'string') return message;
  }
  const { error: nested } = fields;
  if (!nested || typeof nested !== 'object' || !('message' in nested)) return null;
  return typeof nested.message === 'string' ? nested.message : null;
};

const describeObject = (error: object): string => {
  const message = messageIn(error);
  if (message !== null) return truncate(message);
  try {
    return truncate(JSON.stringify(error));
  } catch {
    return '[Circular or unserializable object]';
  }
};

export const serializeError = (error: unknown): string => {
  if (error instanceof Error) {
    const causeText = causeTextOf(error);
    return truncate(causeText ? `${causeText} | ${error.message}` : error.message);
  }
  if (error && typeof error === 'object') return describeObject(error);
  return truncate(String(error));
};

const createLogger = (): pino.Logger => {
  if (isTest || logLevel === 'silent') return pino({ level: 'silent' });

  const file = new DailyLogFile({
    dir: LOGS_DIR,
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
      level: LOG_FILE.LEVEL,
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

