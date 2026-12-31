import { LOG_SANITIZER } from '../constants/logging';

const { REDACTED, MAX_DEPTH, MAX_ARRAY_ITEMS, MAX_STRING_LENGTH } = LOG_SANITIZER;

const SECRET_KEYS = [
  /^(x-mbx-apikey|secret|signature|password|authorization)$/i,
  /^(binance|resend|encrypted)?[-_]?api[-_]?(key|secret)([-_]?encrypted)?$/i,
  /^(session|access|refresh|auth)?[-_]?token$/i,
  /^session[-_]?(id|secret)$/i,
  /^(set-)?cookie$/i,
  /^(listen|encryption)[-_]?key$/i,
];

const SECRET_IN_TEXT = /\b(signature|listenKey|api_?key|api_?secret|token|password)=[^&\s"'\\]+/gi;
const SECRET_HEADER_IN_TEXT = /(x-mbx-apikey\\?["']?\s*[:=]\s*\\?["']?)[a-z0-9]+/gi;
const SECRET_IN_JSON_TEXT =
  /("(?:signature|listenKey|api_?key|api_?secret|token|password|sessionId|x-mbx-apikey)\\*"\s*:\s*\\*")[^"\\]+/gi;
const QUERY_VALUES_IN_TEXT = /(Failed query:[\s\S]*?\bparams: )[\s\S]*?(?=\n\s+at |$)/g;
// eslint-disable-next-line sonarjs/super-linear-regex -- a log line carries one or two of these errors, so the repeated scan stays short
const QUERY_VALUES_IN_LINE = /(Failed query:(?:\\.|[^"\\])*?params: )(?:\\.|[^"\\])*?(?=\\n\s+at |")/g;
const RESERVED_KEYS = new Set(['level', 'time', 'msg', 'pid', 'hostname']);
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const LONG_KEY = /(?<![A-Za-z0-9])[A-Za-z0-9]{60,}(?![A-Za-z0-9])/g;

export const redactText = (text: string): string =>
  text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(SECRET_IN_TEXT, `$1=${REDACTED}`)
    .replace(SECRET_HEADER_IN_TEXT, `$1${REDACTED}`)
    .replace(SECRET_IN_JSON_TEXT, `$1${REDACTED}`)
    .replace(LONG_KEY, REDACTED);

export const redactLine = (line: string): string => redactText(line).replace(QUERY_VALUES_IN_LINE, `$1${REDACTED}`);

const cleanText = (text: string): string => shorten(redactText(text).replace(QUERY_VALUES_IN_TEXT, `$1${REDACTED}`));

const shorten = (text: string): string =>
  text.length <= MAX_STRING_LENGTH
    ? text
    : `${text.slice(0, MAX_STRING_LENGTH)}... [truncated, ${text.length} chars total]`;

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const hasToJson = (value: object): value is { toJSON: () => unknown } =>
  typeof (value as { toJSON?: unknown }).toJSON === 'function';

const isSecret = (owner: object, key: string, item: unknown): boolean => {
  if (item === null || item === undefined) return false;
  return SECRET_KEYS.some((secretKey) => secretKey.test(key)) || (key === 'params' && 'query' in owner);
};

const sanitizeEntries = (value: object, ancestors: object[]): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSecret(value, key, item) ? REDACTED : sanitizeValue(item, ancestors),
    ]),
  );

const describeHttpMessage = (value: object): Record<string, unknown> | null => {
  const { method, url, statusCode } = value as { method?: unknown; url?: unknown; statusCode?: unknown };
  if (typeof method === 'string' && typeof url === 'string') return { method, url: cleanText(url) };
  return typeof statusCode === 'number' ? { statusCode } : null;
};

const sanitizeError = (error: Error, ancestors: object[]): Record<string, unknown> => ({
  type: error.name,
  message: cleanText(error.message),
  stack: error.stack ? cleanText(error.stack) : undefined,
  ...(error.cause === undefined ? {} : { cause: sanitizeValue(error.cause, ancestors) }),
  ...sanitizeEntries(Object.fromEntries(Object.entries(error)), ancestors),
});

const classNameOf = ({ constructor }: { constructor?: { name?: string } }): string => constructor?.name ?? 'Object';

const sanitizeObject = (value: object, parents: object[]): unknown => {
  if (parents.includes(value)) return '[Circular]';
  if (parents.length >= MAX_DEPTH) return '[Too deep]';
  const ancestors = [...parents, value];

  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, ancestors));
    return value.length > MAX_ARRAY_ITEMS ? [...items, `[${value.length - MAX_ARRAY_ITEMS} more]`] : items;
  }
  if (value instanceof Error) return sanitizeError(value, ancestors);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (value instanceof Map) return sanitizeValue(Object.fromEntries(value), ancestors);
  if (value instanceof Set) return sanitizeValue([...value], ancestors);
  if (isPlainObject(value)) return sanitizeEntries(value, ancestors);
  if (hasToJson(value)) return sanitizeValue(value.toJSON(), ancestors);
  const httpMessage = describeHttpMessage(value);
  if (httpMessage) return httpMessage;
  return `[${classNameOf(value)}]`;
};

const sanitizeValue = (value: unknown, parents: object[]): unknown => {
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return '[Function]';
  if (typeof value !== 'object' || value === null) return value;
  return sanitizeObject(value, parents);
};

export const sanitizeLogFields = (fields: Record<string, unknown>): Record<string, unknown> => {
  try {
    const safeFields = sanitizeEntries(fields, []);
    return Object.fromEntries(
      Object.entries(safeFields).map(([key, value]) => [RESERVED_KEYS.has(key) ? `field_${key}` : key, value]),
    );
  } catch {
    return { logError: 'Log fields could not be read' };
  }
};
