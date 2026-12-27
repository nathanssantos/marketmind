import { generateNewOrderId, getOrderIdPrefix } from 'binance';
import { serializeError } from '../../utils/errors';
import { BinanceIpBannedError, BinanceNetworkOutageError } from '../binance-api-cache';
import { binanceErrorCode, binanceErrorText } from '../binance-errors';
import { logger } from '../logger';

const FUTURES_ORDER_ID_NETWORK = 'usdm';
const BROKER_ID_MARKER = 'x-';
const SDK_ORDER_ID_PREFIX_VERSIONS = ['v1', 'v2'] as const;

const OUTCOME_UNKNOWN_CODES: ReadonlySet<number> = new Set([-1000, -1001, -1006, -1007]);
const OUTCOME_UNKNOWN_TEXTS = ['status unknown', 'unknown error'] as const;

export const SUBMIT_OUTCOME_LOOKUP = {
  MAX_ATTEMPTS: 3,
  RETRY_DELAY_MS: 500,
} as const;

export interface RecoverableSubmit<T> {
  clientOrderId: string;
  submit: () => Promise<T>;
  findSubmitted: () => Promise<T | null>;
}

export const generateFuturesClientOrderId = (): string => generateNewOrderId(FUTURES_ORDER_ID_NETWORK);

export const isFuturesClientOrderIdIssuedByTheApp = (clientOrderId: string | null | undefined): boolean =>
  !!clientOrderId
  && SDK_ORDER_ID_PREFIX_VERSIONS.some((version) =>
    clientOrderId.startsWith(`${BROKER_ID_MARKER}${getOrderIdPrefix(FUTURES_ORDER_ID_NETWORK, version)}`));

export const isSubmitOutcomeUnknown = (error: unknown): boolean => {
  if (error instanceof BinanceIpBannedError || error instanceof BinanceNetworkOutageError) return false;
  const code = binanceErrorCode(error);
  if (code === undefined || code >= 0 || OUTCOME_UNKNOWN_CODES.has(code)) return true;
  const text = binanceErrorText(error);
  return OUTCOME_UNKNOWN_TEXTS.some((fragment) => text.includes(fragment));
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const findSubmittedWithRetries = async <T>({ clientOrderId, findSubmitted }: RecoverableSubmit<T>): Promise<T | null> => {
  for (let attempt = 1; attempt <= SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS; attempt += 1) {
    try {
      const found = await findSubmitted();
      if (found) return found;
    } catch (lookupError) {
      logger.warn({ clientOrderId, attempt, error: serializeError(lookupError) }, '[SubmitRecovery] Lookup by client order id failed');
    }
    if (attempt < SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS) await wait(SUBMIT_OUTCOME_LOOKUP.RETRY_DELAY_MS);
  }
  return null;
};

export const submitRecoveringUnknownOutcome = async <T>(recoverable: RecoverableSubmit<T>): Promise<T> => {
  try {
    return await recoverable.submit();
  } catch (submitError) {
    if (!isSubmitOutcomeUnknown(submitError)) throw submitError;

    const { clientOrderId } = recoverable;
    logger.warn({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] Submit outcome unknown, looking the order up by client order id');

    const found = await findSubmittedWithRetries(recoverable);
    if (!found) {
      logger.error({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] Order not confirmed by client order id, reporting the submit as failed');
      throw submitError;
    }

    logger.info({ clientOrderId }, '[SubmitRecovery] Order found by client order id, continuing as placed');
    return found;
  }
};
