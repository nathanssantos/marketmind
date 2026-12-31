
const REDUCE_ONLY_REJECTED_CODE = -2022;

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
  const e = error as BinanceErrorShape | null | undefined;
  if (!e) return '';
  if (typeof e === 'string') return (e as string).toLowerCase();
  const parts = [e.message, e.msg, e.body?.msg].filter((p): p is string => typeof p === 'string');
  let text = parts.join(' ');
  if (e.cause && e.cause !== e) text += ` ${  binanceErrorText(e.cause)}`;
  return text.toLowerCase();
};

const ORDER_NO_LONGER_KEPT_CODES = new Set([-2013, -2026]);

export const isOrderNoLongerKept = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  return code !== undefined && ORDER_NO_LONGER_KEPT_CODES.has(code);
};

const API_KEY_REFUSAL_CODES = new Set([-2014, -2015]);

export const isApiKeyRefused = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  return code !== undefined && API_KEY_REFUSAL_CODES.has(code);
};

export const isTimestampError = (error: unknown): boolean => {
  if (binanceErrorCode(error) === -1021) return true;
  const t = binanceErrorText(error);
  return t.includes('ahead of the server') || t.includes('recvwindow');
};

export const isOrderNotFound = (error: unknown): boolean => {
  if (binanceErrorCode(error) === -2011) return true;
  const t = binanceErrorText(error);
  return t.includes('unknown order')
    || t.includes('order does not exist')
    || t.includes('does not exist')
    || t.includes('not found');
};

export const isBenignMarginTypeError = (error: unknown): boolean => {
  const code = binanceErrorCode(error);
  if (code === -4046 || code === -4067) return true;
  const t = binanceErrorText(error);
  return t.includes('no need to change margin type')
    || t.includes('margin type cannot be changed');
};

export const isReduceOnlyRejected = (error: unknown): boolean =>
  binanceErrorCode(error) === REDUCE_ONLY_REJECTED_CODE || binanceErrorText(error).includes('reduceonly order is rejected');
