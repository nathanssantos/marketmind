import { generateNewOrderId, getOrderIdPrefix } from 'binance';
import { serializeError } from '../../utils/errors';
import { binanceApiCache, BinanceIpBannedError, BinanceNetworkOutageError } from '../binance/binance-api-cache';
import { binanceErrorCode, binanceErrorText } from '../binance/binance-errors';
import { logger } from '../../logging/logger';

const FUTURES_ORDER_ID_NETWORK = 'usdm';
const BROKER_ID_MARKER = 'x-';
const SDK_ORDER_ID_PREFIX_VERSIONS = ['v1', 'v2'] as const;

const OUTCOME_UNKNOWN_CODE = {
  UNKNOWN: -1000,
  DISCONNECTED: -1001,
  UNEXPECTED_RESPONSE: -1006,
  TIMEOUT: -1007,
} as const;
const OUTCOME_UNKNOWN_CODES: ReadonlySet<number> = new Set(Object.values(OUTCOME_UNKNOWN_CODE));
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

export const ORDER_MAY_HAVE_BEEN_PLACED = 'Binance did not confirm this order. It may have been placed. Check your orders and positions on Binance before you send it again.';

export class SubmitOutcomeUnreadError extends Error {
  constructor(readonly clientOrderId: string, submitError: unknown) {
    super(ORDER_MAY_HAVE_BEEN_PLACED, { cause: submitError });
    this.name = 'SubmitOutcomeUnreadError';
  }
}

type SubmittedOrder<T> = { state: 'FOUND'; order: T } | { state: 'ABSENT' } | { state: 'NOT_READ' };

const lookUpSubmitted = async <T>({ clientOrderId, findSubmitted }: RecoverableSubmit<T>): Promise<SubmittedOrder<T>> => {
  let state: SubmittedOrder<T> = { state: 'NOT_READ' };
  for (let attempt = 1; attempt <= SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS; attempt += 1) {
    try {
      const order = await findSubmitted();
      if (order) return { state: 'FOUND', order };
      state = { state: 'ABSENT' };
    } catch (lookupError) {
      state = { state: 'NOT_READ' };
      logger.warn({ clientOrderId, attempt, error: serializeError(lookupError) }, '[SubmitRecovery] Lookup by client order id failed');
    }
    if (attempt < SUBMIT_OUTCOME_LOOKUP.MAX_ATTEMPTS) await wait(SUBMIT_OUTCOME_LOOKUP.RETRY_DELAY_MS);
  }
  return state;
};

export const submitRecoveringUnknownOutcome = async <T>(recoverable: RecoverableSubmit<T>): Promise<T> => {
  try {
    return await recoverable.submit();
  } catch (submitError) {
    if (!isSubmitOutcomeUnknown(submitError)) throw submitError;

    const { clientOrderId } = recoverable;
    logger.warn({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] Submit outcome unknown, looking the order up by client order id');

    const submitted = await lookUpSubmitted(recoverable);
    if (submitted.state === 'NOT_READ') {
      logger.error({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] Order could not be looked up, it may be on the exchange');
      throw new SubmitOutcomeUnreadError(clientOrderId, submitError);
    }
    if (submitted.state === 'ABSENT') {
      logger.error({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] The exchange does not have the order, reporting the submit as failed');
      throw submitError;
    }

    logger.info({ clientOrderId }, '[SubmitRecovery] Order found by client order id, continuing as placed');
    return submitted.order;
  }
};

const PAUSE_BEFORE_THE_SECOND_LOOK_MS = 1_000;
const OUTAGE_CHECK_INTERVAL_MS = 500;
const OUTAGE_WAIT_LIMIT_MS = 30_000;

export interface RepeatableSubmit<T> extends RecoverableSubmit<T> {
  isRefused: (order: T) => boolean;
}

export interface SettledSubmit<T> {
  order: T;
  wasSubmittedTwice: boolean;
}

export const outageEndsInTime = async (): Promise<boolean> => {
  const waitUntil = Date.now() + OUTAGE_WAIT_LIMIT_MS;
  while (binanceApiCache.isOutage()) {
    if (Date.now() >= waitUntil) return false;
    await wait(OUTAGE_CHECK_INTERVAL_MS);
  }
  return true;
};

const findUnlessAbsentTwice = async <T>(submission: RepeatableSubmit<T>, submitError: unknown): Promise<T | null> => {
  const takeWhenFound = (submitted: SubmittedOrder<T>): T | null => {
    if (submitted.state === 'ABSENT') return null;
    if (submitted.state === 'NOT_READ' || submission.isRefused(submitted.order)) throw submitError;
    return submitted.order;
  };

  const found = takeWhenFound(await lookUpSubmitted(submission));
  if (found) return found;
  await wait(PAUSE_BEFORE_THE_SECOND_LOOK_MS);
  if (!(await outageEndsInTime())) throw submitError;
  return takeWhenFound(await lookUpSubmitted(submission));
};

export const submitAgainWhenAbsent = async <T>(submission: RepeatableSubmit<T>): Promise<SettledSubmit<T>> => {
  const { clientOrderId, submit, isRefused } = submission;
  try {
    return { order: await submit(), wasSubmittedTwice: false };
  } catch (submitError) {
    if (!isSubmitOutcomeUnknown(submitError)) throw submitError;
    logger.warn({ clientOrderId, error: serializeError(submitError) }, '[SubmitRecovery] Submit outcome unknown, looking the order up by client order id');

    const found = await findUnlessAbsentTwice(submission, submitError);
    if (found) return { order: found, wasSubmittedTwice: false };
  }

  logger.warn({ clientOrderId }, '[SubmitRecovery] The exchange does not have the order, submitting it once more');
  try {
    return { order: await submit(), wasSubmittedTwice: true };
  } catch (secondError) {
    const submitted = await lookUpSubmitted(submission);
    if (submitted.state !== 'FOUND' || isRefused(submitted.order)) throw secondError;
    return { order: submitted.order, wasSubmittedTwice: true };
  }
};
