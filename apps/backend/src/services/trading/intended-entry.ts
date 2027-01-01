import type { PositionSide } from '@marketmind/types';
import { and, desc, eq, ne } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { tradeExecutions, type NewTradeExecution, type TradeExecution, type Wallet } from '../../db/schema';
import { toStoredAmount } from '../../utils/stored-decimals';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { toFuturesOrder } from '../binance/binance-futures-order-shapes';
import { logger, serializeError } from '../../logging/logger';
import { findOpeningTrade, type AdoptedPosition } from '../position-sync/position-opening-order';
import { recordOrder } from './order-record';

const ENTRY_BEING_SENT = 'submitting';
const OPENING_ORDER_READ_PATIENCE_MS = 10 * TIME_MS.MINUTE;

export const isNotAnEntryBeingSent = ne(tradeExecutions.status, ENTRY_BEING_SENT);

export type IntendedEntry = Omit<NewTradeExecution, 'id' | 'status'> & { clientOrderId: string };

export const storeIntendedEntry = async ({ clientOrderId, ...entry }: IntendedEntry): Promise<void> => {
  await db
    .delete(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, entry.walletId), eq(tradeExecutions.symbol, entry.symbol), eq(tradeExecutions.status, ENTRY_BEING_SENT)));
  await db.insert(tradeExecutions).values({ ...entry, id: clientOrderId, status: ENTRY_BEING_SENT });
};

export const forgetIntendedEntry = async (clientOrderId: string): Promise<void> => {
  try {
    await db.delete(tradeExecutions).where(and(eq(tradeExecutions.id, clientOrderId), eq(tradeExecutions.status, ENTRY_BEING_SENT)));
  } catch (error) {
    logger.warn({ clientOrderId, error: serializeError(error) }, '[IntendedEntry] Entry that is over was not removed, the next entry of the symbol removes it');
  }
};

interface OpenedEntry {
  clientOrderId: string;
  entryOrderId: string | null;
  entryPrice: number;
  quantity: number;
  leverage?: number;
  liquidationPrice?: string;
}

export const openIntendedEntry = async ({ clientOrderId, entryPrice, quantity, ...rest }: OpenedEntry): Promise<TradeExecution | null> => {
  const price = entryPrice.toString();
  const [opened] = await db
    .update(tradeExecutions)
    .set({
      ...rest, status: 'open', entryPrice: price, quantity: toStoredAmount(quantity), firstEntryQuantity: toStoredAmount(quantity), lastEntryPrice: price,
      highestPriceSinceEntry: price, lowestPriceSinceEntry: price, updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, clientOrderId), eq(tradeExecutions.status, ENTRY_BEING_SENT)))
    .returning();
  return opened ?? null;
};

interface HeldSide {
  walletId: string;
  symbol: string;
  side: PositionSide;
}

const readIntendedEntries = ({ walletId, symbol, side }: HeldSide): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.side, side),
      eq(tradeExecutions.marketType, 'FUTURES'),
      eq(tradeExecutions.status, ENTRY_BEING_SENT),
    ))
    .orderBy(desc(tradeExecutions.openedAt));

export const isIntendedEntry = async (clientOrderId: string): Promise<boolean> => {
  const [intended] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, clientOrderId), eq(tradeExecutions.status, ENTRY_BEING_SENT)))
    .limit(1);
  return !!intended;
};

export type IntentOfPosition =
  | { state: 'NONE' }
  | { state: 'NOT_READ' }
  | { state: 'FOUND'; clientOrderId: string; entryOrderId: string };

interface PositionToExplain extends AdoptedPosition {
  wallet: Pick<Wallet, 'id' | 'userId'>;
}

export const findIntentOfPosition = async ({ wallet, ...position }: PositionToExplain): Promise<IntentOfPosition> => {
  const { client, symbol, walletId, side } = position;
  const intendedEntries = await readIntendedEntries(position);
  const [newest] = intendedEntries;
  if (!newest) return { state: 'NONE' };

  try {
    const openingTrade = await findOpeningTrade(position);
    if (!openingTrade) return { state: 'NONE' };
    const openingOrder = toFuturesOrder(await guardBinanceCall(() => client.getOrder({ symbol, orderId: openingTrade.orderId })));
    const intended = intendedEntries.find(({ id }) => id === openingOrder.clientOrderId);
    if (!intended) return { state: 'NONE' };
    await recordOrder({ wallet, marketType: 'FUTURES', order: openingOrder });
    return { state: 'FOUND', clientOrderId: intended.id, entryOrderId: openingOrder.orderId };
  } catch (error) {
    const mayStillBeRead = Date.now() - newest.openedAt.getTime() < OPENING_ORDER_READ_PATIENCE_MS;
    logger.warn({ walletId, symbol, side, mayStillBeRead, error: serializeError(error) }, '[IntendedEntry] Order that opened the position could not be read');
    return { state: mayStillBeRead ? 'NOT_READ' : 'NONE' };
  }
};
