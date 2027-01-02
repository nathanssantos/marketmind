import type { TradeExecution } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import type { FuturesOrderUpdate } from './types';

const RECORDS_KEPT = 200;
export const ALGO_FILL_CHECK_DELAY_MS = 10_000;

interface OrderFills {
  firstFillTime: number;
  quantitySeen: number;
}

interface StoredSizeBeforeReport {
  executionId: string;
  reportTime: number;
  storedQuantity: number;
}

interface ExitOrderFill {
  walletId: string;
  orderId: number;
  executionId: string;
  storedQuantity: number;
  filledQuantity: number;
  sizeLeft: number;
}

const fillsByOrder = new Map<string, OrderFills>();
const executionIdByTriggeredAlgo = new Map<string, string>();
const triggerTimeByExecution = new Map<string, number>();
const waitingEntryByReducingOrder = new Map<string, TradeExecution>();
let storedSizesBeforeReports: StoredSizeBeforeReport[] = [];

const keyOf = (walletId: string, orderId: string | number): string => `${walletId}:${orderId}`;

const keep = <Value>(records: Map<string, Value>, key: string, value: Value): void => {
  records.delete(key);
  records.set(key, value);
  const [oldest] = records.keys();
  if (records.size > RECORDS_KEPT && oldest !== undefined) records.delete(oldest);
};

export const rememberOrderFill = (walletId: string, { T: fillTime, o: { i: orderId, l: lastFilledQuantity } }: FuturesOrderUpdate): void => {
  const key = keyOf(walletId, orderId);
  const known = fillsByOrder.get(key);
  keep(fillsByOrder, key, {
    firstFillTime: Math.min(known?.firstFillTime ?? fillTime, fillTime),
    quantitySeen: roundToDecimals((known?.quantitySeen ?? 0) + parseFloat(lastFilledQuantity)),
  });
};

export const rememberStoredSizeBeforeReport = (record: StoredSizeBeforeReport): void => {
  storedSizesBeforeReports = [...storedSizesBeforeReports, record].slice(-RECORDS_KEPT);
};

export const rememberExecutionOfTriggeredAlgo = (walletId: string, algoId: string, executionId: string): void => {
  keep(executionIdByTriggeredAlgo, keyOf(walletId, algoId), executionId);
  keep(triggerTimeByExecution, executionId, Date.now());
};

export const isFillOfTriggeredAlgoAwaited = (executionId: string): boolean =>
  Date.now() - (triggerTimeByExecution.get(executionId) ?? 0) < ALGO_FILL_CHECK_DELAY_MS;

export const executionOfTriggeredAlgo = (walletId: string, algoId: string): string | undefined =>
  executionIdByTriggeredAlgo.get(keyOf(walletId, algoId));

export const rememberEntryOfReducingOrder = (entry: TradeExecution): void => {
  if (entry.entryOrderId) keep(waitingEntryByReducingOrder, keyOf(entry.walletId, entry.entryOrderId), entry);
};

export const takeEntryOfReducingOrder = (walletId: string, orderIds: readonly string[]): TradeExecution | null => {
  for (const orderId of orderIds) {
    const key = keyOf(walletId, orderId);
    const entry = waitingEntryByReducingOrder.get(key);
    if (!entry) continue;
    waitingEntryByReducingOrder.delete(key);
    return entry;
  }
  return null;
};

export const filledTheWholeEntry = ({ walletId, orderId, executionId, storedQuantity, filledQuantity, sizeLeft }: ExitOrderFill): boolean => {
  const fills = fillsByOrder.get(keyOf(walletId, orderId));
  if (fills?.quantitySeen !== roundToDecimals(filledQuantity)) return false;

  const beforeTheOrder = storedSizesBeforeReports.find(
    (record) => record.executionId === executionId && record.reportTime >= fills.firstFillTime,
  );
  if (beforeTheOrder) return filledQuantity >= beforeTheOrder.storedQuantity;

  const mayAlreadyCarryTheFill = roundToDecimals(storedQuantity) === roundToDecimals(sizeLeft);
  return !mayAlreadyCarryTheFill && filledQuantity >= storedQuantity;
};
