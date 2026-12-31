import pino from 'pino';
import { colorize, type ColorName } from './formatters/colors';

type LogMethod = (message: string, data?: Record<string, unknown>) => void;

export interface Logger {
  info: LogMethod;
  warn: LogMethod;
  error: LogMethod;
  debug: LogMethod;
}

export interface LoggerOptions {
  prefix?: string;
  silent?: boolean;
  adapter?: 'pino' | 'console';
  pinoInstance?: pino.Logger;
}

type Level = keyof Logger;

const PRETTY_TRANSPORT = {
  target: 'pino-pretty',
  options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
} as const;

const CONSOLE_STYLE: Record<Level, { method: 'log' | 'warn' | 'error'; color: ColorName }> = {
  info: { method: 'log', color: 'cyan' },
  warn: { method: 'warn', color: 'yellow' },
  error: { method: 'error', color: 'red' },
  debug: { method: 'log', color: 'magenta' },
};

let sharedPinoInstance: pino.Logger | null = null;

const getSharedPino = (): pino.Logger => {
  sharedPinoInstance ??= pino({
    level: process.env['LOG_LEVEL'] ?? 'info',
    transport: process.env['NODE_ENV'] === 'production' ? undefined : PRETTY_TRANSPORT,
    formatters: { level: (label) => ({ level: label }) },
  });
  return sharedPinoInstance;
};

const loggerOf = (methodFor: (level: Level) => LogMethod): Logger => ({
  info: methodFor('info'),
  warn: methodFor('warn'),
  error: methodFor('error'),
  debug: methodFor('debug'),
});

const createPinoLogger = (prefix: string, pinoInstance: pino.Logger = getSharedPino()): Logger =>
  loggerOf((level) => (message, data) => {
    const line = `[${prefix}] ${message}`;
    if (data) pinoInstance[level](data, line);
    else pinoInstance[level](line);
  });

const createConsoleLogger = (prefix: string): Logger =>
  loggerOf((level) => (message, data) => {
    const { method, color } = CONSOLE_STYLE[level];
    const time = colorize(new Date().toLocaleTimeString('en-US', { hour12: false }), 'gray');
    const tag = colorize(`[${prefix}]`, color);
    const details = data ? ` ${JSON.stringify(data)}` : '';
    console[method](`${time} ${tag} ${message}${details}`);
  });

const SILENT_LOGGER = loggerOf(() => () => undefined);

export const createLogger = (prefix: string, { silent = false, adapter = 'pino', pinoInstance }: LoggerOptions = {}): Logger => {
  if (silent) return SILENT_LOGGER;
  return adapter === 'console' ? createConsoleLogger(prefix) : createPinoLogger(prefix, pinoInstance);
};
