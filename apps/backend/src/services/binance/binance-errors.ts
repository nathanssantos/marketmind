
const ERROR_CODE = {
  TIMESTAMP_OUTSIDE_WINDOW: -1021,
  CANCEL_REJECTED: -2011,
  NO_SUCH_ORDER: -2013,
  BAD_API_KEY_FORMAT: -2014,
  REJECTED_API_KEY: -2015,
  REDUCE_ONLY_REJECTED: -2022,
  ORDER_ARCHIVED: -2026,
  MARGIN_TYPE_ALREADY_SET: -4046,
  MARGIN_TYPE_BLOCKED_BY_ORDERS: -4067,
} as const;

interface BinanceErrorShape {
  code?: number;
  msg?: string;
  message?: string;
  body?: { code?: number; msg?: string };
  cause?: unknown;
}

export const binanceErrorCode = (error: unknown): number | undefined => {
  const e = error as BinanceErrorShape | null | undefined;
  if (!e || typeof e !== 'object') return undefined;
  if (typeof e.code === 'number') return e.code;
  if (typeof e.body?.code === 'number') return e.body.code;
  if (e.cause && e.cause !== e) return binanceErrorCode(e.cause);
  return undefined;
};

export const binanceErrorText = (error: unknown): string => {
  const e = error as BinanceErrorShape | string | null | undefined;
  if (!e) return '';
  if (typeof e === 'string') return e.toLowerCase();
  const parts = [e.message, e.msg, e.body?.msg].filter((p): p is string => typeof p === 'string');
  let text = parts.join(' ');
  if (e.cause && e.cause !== e) text += ` ${  binanceErrorText(e.cause)}`;
  return text.toLowerCase();
};

const ORDER_NO_LONGER_KEPT_CODES = new Set<number>([ERROR_CODE.NO_SUCH_ORDER, ERROR_CODE.ORDER_ARCHIVED]);

export const isOrderNoLongerKept = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  return code !== undefined && ORDER_NO_LONGER_KEPT_CODES.has(code);
};

const API_KEY_REFUSAL_CODES = new Set<number>([ERROR_CODE.BAD_API_KEY_FORMAT, ERROR_CODE.REJECTED_API_KEY]);

export const isApiKeyRefused = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  return code !== undefined && API_KEY_REFUSAL_CODES.has(code);
};

export const isTimestampError = (error: unknown): boolean => {
  if (binanceErrorCode(error) === ERROR_CODE.TIMESTAMP_OUTSIDE_WINDOW) return true;
  const t = binanceErrorText(error);
  return t.includes('ahead of the server') || t.includes('recvwindow');
};

export const isOrderNotFound = (error: unknown): boolean => {
  if (binanceErrorCode(error) === ERROR_CODE.CANCEL_REJECTED) return true;
  const t = binanceErrorText(error);
  return t.includes('unknown order')
    || t.includes('order does not exist')
    || t.includes('does not exist')
    || t.includes('not found');
};

export const isBenignMarginTypeError = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  if (code === ERROR_CODE.MARGIN_TYPE_ALREADY_SET || code === ERROR_CODE.MARGIN_TYPE_BLOCKED_BY_ORDERS) return true;
  const t = binanceErrorText(error);
  return t.includes('no need to change margin type')
    || t.includes('margin type cannot be changed');
};

export const isReduceOnlyRejected = (error: unknown): boolean =>
  binanceErrorCode(error) === ERROR_CODE.REDUCE_ONLY_REJECTED || binanceErrorText(error).includes('reduceonly order is rejected');
