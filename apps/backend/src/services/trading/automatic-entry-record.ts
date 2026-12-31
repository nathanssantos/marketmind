import type { FuturesPosition, MarketType, PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { EXIT_REASON, RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '../../constants';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';
import { QUANTITY_TOLERANCE, sideOfPosition } from '../position-sync/position-sync-open-entries';
import { getWebSocketService } from '../websocket';
import type { RequestTurn } from '../executions/write-op-mutex';
import {
  type AutomaticEntryTarget,
  closeAfterUnknownSubmit,
  closeAfterUnsavedEntry,
  finishSendingAutomaticEntry,
  startSendingAutomaticEntry,
} from './automatic-entry-claims';
import { refuseEntryPassedByAClose } from './entry-behind-close';
import { type ExchangeOrder, recordOrder, type RecordOrderOptions } from './order-record';
import { isSubmitOutcomeUnknown } from './submit-outcome-recovery';

const recordEntryOrder = async ({ wallet, marketType, order }: RecordOrderOptions): Promise<void> => {
  try {
    await recordOrder({ wallet, marketType, order });
  } catch (error) {
    logger.error(
      { walletId: wallet.id, symbol: order.symbol, orderId: order.orderId, error: serializeError(error) },
      '[AutomaticEntry] Entry order accepted by the exchange was not stored',
    );
  }
};

interface EntryOrderReport {
  walletId: string;
  orderId: string;
  executedQuantity: number;
}

export const isEntryClosedAfterRefusedStop = async ({ walletId, orderId, executedQuantity }: EntryOrderReport): Promise<boolean> => {
  const [closedEntry] = await db
    .select({ id: tradeExecutions.id, quantity: tradeExecutions.quantity })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.entryOrderId, orderId),
        eq(tradeExecutions.status, 'cancelled'),
        eq(tradeExecutions.exitReason, EXIT_REASON.SL_CREATION_FAILED),
      ),
    )
    .limit(1);
  if (!closedEntry || executedQuantity > parseFloat(closedEntry.quantity) + QUANTITY_TOLERANCE) return false;

  logger.info(
    { walletId, orderId, executionId: closedEntry.id, executedQuantity },
    '[AutomaticEntry] Report skipped: the app already closed this entry after its stop was refused',
  );
  return true;
};

interface PositionOnExchange extends AutomaticEntryTarget {
  position: Pick<FuturesPosition, 'positionSide' | 'positionAmt'> | null;
}

export const openTradesAddUpToPosition = async ({ walletId, symbol, position }: PositionOnExchange): Promise<boolean> => {
  const openTrades = await db
    .select({ side: tradeExecutions.side, quantity: tradeExecutions.quantity })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
      ),
    );
  const stored = (side: PositionSide): number =>
    openTrades.filter((trade) => trade.side === side).reduce((total, { quantity }) => total + parseFloat(quantity), 0);
  const quantityOnExchange = position ? Math.abs(parseFloat(position.positionAmt)) : 0;
  const onExchange = (side: PositionSide): number => (position && sideOfPosition(position) === side ? quantityOnExchange : 0);
  const agrees = (side: PositionSide): boolean => Math.abs(stored(side) - onExchange(side)) <= QUANTITY_TOLERANCE;

  if (agrees('LONG') && agrees('SHORT')) return true;

  logger.warn(
    { walletId, symbol, side: position && sideOfPosition(position), quantityOnExchange, quantityStored: { LONG: stored('LONG'), SHORT: stored('SHORT') } },
    '[AutomaticEntry] Entry refused: the position on the exchange differs from the open trades',
  );
  return false;
};

interface EntryOnMarket extends AutomaticEntryTarget {
  marketType: MarketType;
}

const noteFailedSubmit = ({ walletId, symbol, marketType }: EntryOnMarket, error: unknown): void => {
  if (!isSubmitOutcomeUnknown(error)) return;
  closeAfterUnknownSubmit({ walletId, symbol }, marketType);
  logger.error(
    { walletId, symbol, marketType, error: serializeError(error) },
    '[AutomaticEntry] Outcome of the entry is unknown, the symbol is closed to automatic entries',
  );
};

interface AutomaticEntrySend<T> {
  wallet: Pick<Wallet, 'id' | 'userId'>;
  symbol: string;
  marketType: MarketType;
  side: 'BUY' | 'SELL';
  turn: RequestTurn;
  send: () => Promise<T>;
}

export const sendAutomaticEntry = async <T extends { order: ExchangeOrder }>({ wallet, symbol, marketType, side, turn, send }: AutomaticEntrySend<T>): Promise<T> => {
  const target = { walletId: wallet.id, symbol };
  refuseEntryPassedByAClose({ ...target, turn });
  startSendingAutomaticEntry(target, side);
  try {
    const accepted = await send();
    finishSendingAutomaticEntry(target, accepted.order.orderId);
    await recordEntryOrder({ wallet, marketType, order: accepted.order });
    return accepted;
  } catch (error) {
    finishSendingAutomaticEntry(target, null);
    noteFailedSubmit({ ...target, marketType }, error);
    throw error;
  }
};

export const reportUnsavedEntry = ({ walletId, symbol, marketType }: EntryOnMarket, quantity: number, error: unknown): void => {
  logger.error({ walletId, symbol, marketType, quantity, error: serializeError(error) }, '[AutomaticEntry] Entry filled on the exchange was not saved');
  closeAfterUnsavedEntry({ walletId, symbol }, marketType);
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    symbol,
    message: `An automatic entry of ${quantity} ${symbol} was filled on the exchange, but the app could not save it`,
    translation: { key: 'entryNotSaved', params: { symbol, quantity: String(quantity) } },
    timestamp: Date.now(),
  });
};
