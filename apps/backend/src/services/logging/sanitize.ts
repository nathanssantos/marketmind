import { LOG_SANITIZER } from './log-config';

const { REDACTED, MAX_DEPTH, MAX_ARRAY_ITEMS, MAX_STRING_LENGTH } = LOG_SANITIZER;

const SECRET_KEY =
  /^(x-mbx-apikey|(binance|resend|encrypted)?[-_]?api[-_]?(key|secret)([-_]?encrypted)?|secret|signature|listen[-_]?key|password|(session|access|refresh|auth)?[-_]?token|session[-_]?(id|secret)|(set-)?cookie|authorization|encryption[-_]?key)$/i;

const SECRET_IN_TEXT = /\b(signature|listenKey|api_?key|api_?secret|token|password)=[^&\s"'\\]+/gi;
const SECRET_HEADER_IN_TEXT = /(x-mbx-apikey\\?["']?\s*[:=]\s*\\?["']?)[A-Za-z0-9]+/gi;
const LISTEN_KEY_IN_STREAM_URL = /(\/(?:ws|stream)\/)[A-Za-z0-9]{40,}/g;

export const redactText = (text: string): string =>
  text
    .replace(SECRET_IN_TEXT, `$1=${REDACTED}`)
    .replace(SECRET_HEADER_IN_TEXT, `$1${REDACTED}`)
    .replace(LISTEN_KEY_IN_STREAM_URL, `$1${REDACTED}`);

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

const sanitizeEntries = (value: object, ancestors: object[]): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY.test(key) && item !== null && item !== undefined ? REDACTED : sanitizeValue(item, ancestors),
    ]),
  );

const sanitizeError = (error: Error, ancestors: object[]): Record<string, unknown> => ({
  type: error.name,
  message: shorten(redactText(error.message)),
  stack: error.stack ? shorten(redactText(error.stack)) : undefined,
  ...(error.cause === undefined ? {} : { cause: sanitizeValue(error.cause, ancestors) }),
  ...sanitizeEntries({ ...error, message: error.message }, ancestors),
});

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
  return `[${value.constructor?.name ?? 'Object'}]`;
};

const sanitizeValue = (value: unknown, parents: object[]): unknown => {
  if (typeof value === 'string') return shorten(redactText(value));
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return '[Function]';
  if (typeof value !== 'object' || value === null) return value;
  return sanitizeObject(value, parents);
};

export const sanitizeLogFields = (fields: Record<string, unknown>): Record<string, unknown> => {
  try {
    return sanitizeEntries(fields, []);
  } catch {
    return { logError: 'Log fields could not be read' };
  }
};
