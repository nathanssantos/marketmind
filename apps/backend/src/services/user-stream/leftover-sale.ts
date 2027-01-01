import { sleep } from '@marketmind/utils';
import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { getPosition } from '../binance/binance-futures-client';
import { submitFuturesOrder } from '../binance/binance-futures-orders';
import { logger, serializeError } from '../../logging/logger';
import { generateFuturesClientOrderId, isSubmitOutcomeUnknown } from '../trading/submit-outcome-recovery';
import { getWebSocketService } from '../websocket';
import { buildLeftoverClosedNotification, buildLeftoverNotClosedNotification } from './emit-position-toast';
import { latestReportedSize, sizeOnSide } from './fill-reports';
import type { FuturesOrderUpdate } from './types';

const ORDER_FILLED = 'FILLED';
const LOOKUP_ATTEMPTS = 3;
const LOOKUP_DELAY_MS = 500;
const SALES_KEPT = 200;

interface Leftover {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
  side: PositionSide;
  executionId: string;
  quantity: number;
}

const isReportedFilledByClientId = new Map<string, boolean>();

export const ownsLeftoverSaleReport = ({ o: { c: clientOrderId, X: status } }: FuturesOrderUpdate): boolean => {
  if (!isReportedFilledByClientId.has(clientOrderId)) return false;
  if (status === ORDER_FILLED) isReportedFilledByClientId.set(clientOrderId, true);
  return true;
};

const startSale = (): string => {
  const clientOrderId = generateFuturesClientOrderId();
  isReportedFilledByClientId.set(clientOrderId, false);
  const [oldest] = isReportedFilledByClientId.keys();
  if (isReportedFilledByClientId.size > SALES_KEPT && oldest !== undefined) isReportedFilledByClientId.delete(oldest);
  return clientOrderId;
};

const isAnotherEntryAlive = async ({ walletId, symbol, executionId }: Leftover): Promise<boolean> => {
  const [other] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.marketType, 'FUTURES'),
      inArray(tradeExecutions.status, ['open', 'pending']),
      ne(tradeExecutions.id, executionId),
    ))
    .limit(1);
  return !!other;
};

const readUnchangedLeftover = async (leftover: Leftover): Promise<number | null> => {
  const { apiClient, walletId, symbol, side, quantity } = leftover;
  try {
    if (await isAnotherEntryAlive(leftover)) return null;
    const position = await getPosition(apiClient, symbol);
    const heldNow = roundToDecimals(sizeOnSide(parseFloat(position?.positionAmt ?? '0'), side));
    const reportedNow = roundToDecimals(latestReportedSize(walletId, symbol, side));
    return heldNow === roundToDecimals(quantity) && heldNow === reportedNow ? heldNow : null;
  } catch (error) {
    logger.warn({ walletId, symbol, error: serializeError(error) }, '[FuturesUserStream] Leftover not read again - not sold');
    return null;
  }
};

const isSaleFilledOnTheExchange = async ({ apiClient, symbol }: Leftover, clientOrderId: string): Promise<boolean> => {
  for (let attempt = 1; attempt <= LOOKUP_ATTEMPTS; attempt += 1) {
    if (isReportedFilledByClientId.get(clientOrderId)) return true;
    try {
      const order = await guardBinanceCall(() => apiClient.getOrder({ symbol, origClientOrderId: clientOrderId }));
      if (order.status === ORDER_FILLED) return true;
    } catch (error) {
      logger.warn({ symbol, clientOrderId, attempt, error: serializeError(error) }, '[FuturesUserStream] Leftover sale not found by its client id');
    }
    await sleep(LOOKUP_DELAY_MS);
  }
  return isReportedFilledByClientId.get(clientOrderId) ?? false;
};

const submitSale = async (leftover: Leftover, quantity: string, clientOrderId: string): Promise<string | null> => {
  const { apiClient, symbol, side } = leftover;
  try {
    const { status } = await submitFuturesOrder(apiClient, {
      symbol,
      side: side === 'LONG' ? 'SELL' : 'BUY',
      type: 'MARKET',
      quantity,
      reduceOnly: true,
      newClientOrderId: clientOrderId,
    });
    return status === ORDER_FILLED || (await isSaleFilledOnTheExchange(leftover, clientOrderId)) ? null : status;
  } catch (error) {
    if (isSubmitOutcomeUnknown(error) && (await isSaleFilledOnTheExchange(leftover, clientOrderId))) return null;
    return serializeError(error);
  }
};

export const sellLeftover = async (leftover: Leftover): Promise<boolean> => {
  const { walletId, symbol, executionId } = leftover;
  const heldNow = await readUnchangedLeftover(leftover);
  if (heldNow === null) {
    logger.warn({ walletId, symbol, executionId, quantity: leftover.quantity }, '[FuturesUserStream] Rest of the position not proven to be a leftover - kept open');
    return false;
  }

  const quantity = String(heldNow);
  const clientOrderId = startSale();
  const reasonNotFilled = await submitSale(leftover, quantity, clientOrderId);
  if (reasonNotFilled === null) {
    logger.info({ walletId, symbol, executionId, quantity }, '[FuturesUserStream] Leftover closed with a market order');
    getWebSocketService()?.emitNotification(walletId, buildLeftoverClosedNotification({ symbol, quantity }));
    return true;
  }

  isReportedFilledByClientId.delete(clientOrderId);
  logger.error({ walletId, symbol, executionId, quantity, reason: reasonNotFilled }, '[FuturesUserStream] Leftover could not be closed - kept open');
  getWebSocketService()?.emitNotification(walletId, buildLeftoverNotClosedNotification({ symbol, quantity, reason: reasonNotFilled }));
  return false;
};
