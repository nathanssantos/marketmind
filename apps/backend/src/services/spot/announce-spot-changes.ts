import type { Order } from '../../db/schema';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { logger } from '../../logging/logger';
import { broadcastStoredExecution, tellTheScreen } from '../executions/stored-execution-broadcast';
import {
  emitPositionClosedToast,
  emitPositionOpenedToast,
  emitPositionPartialCloseToast,
  emitPositionPyramidedToast,
} from '../user-stream/emit-position-toast';
import { emitPositionClosedEvents } from '../wallets/wallet-broadcast';
import type { SpotTradeChange } from './apply-spot-fills';

type ChangeOf<Kind extends SpotTradeChange['kind']> = Extract<SpotTradeChange, { kind: Kind }>;
type Announcers = { [Kind in SpotTradeChange['kind']]: (change: ChangeOf<Kind>) => void };

const tradeOnTheNotice = ({ trade: { id, symbol, side } }: SpotTradeChange) => ({ executionId: id, symbol, side });

const announcers: Announcers = {
  OPENED: (change) => {
    const { trade } = change;
    broadcastStoredExecution(trade);
    tellTheScreen(trade.walletId, (socket) => emitPositionOpenedToast(socket, trade.walletId, {
      ...tradeOnTheNotice(change), entryPrice: parseFloat(trade.entryPrice), quantity: parseFloat(trade.quantity),
    }));
  },
  INCREASED: (change) => {
    const { trade, addedQuantity, addedPrice } = change;
    broadcastStoredExecution(trade);
    tellTheScreen(trade.walletId, (socket) => emitPositionPyramidedToast(socket, trade.walletId, {
      ...tradeOnTheNotice(change), addedQuantity, addedPrice, newAvgEntryPrice: parseFloat(trade.entryPrice), newQuantity: parseFloat(trade.quantity),
    }));
  },
  REDUCED: (change) => {
    const { trade, soldQuantity, exitPrice, pnl } = change;
    broadcastStoredExecution(trade);
    tellTheScreen(trade.walletId, (socket) => emitPositionPartialCloseToast(socket, trade.walletId, {
      ...tradeOnTheNotice(change), closedQuantity: soldQuantity, remainingQuantity: parseFloat(trade.quantity), exitPrice, partialPnl: pnl,
    }));
  },
  CLOSED: (change) => {
    const { trade, result: { pnl, pnlPercent, exitReason, exitPrice } } = change;
    const exit = { pnl, pnlPercent, exitReason, exitPrice: exitPrice ?? 0 };
    logger.info({ walletId: trade.walletId, executionId: trade.id, symbol: trade.symbol, ...exit }, '[SpotLedger] Trade closed');
    emitPositionClosedEvents({ walletId: trade.walletId, execution: trade, ...exit });
    tellTheScreen(trade.walletId, (socket) => emitPositionClosedToast(socket, trade.walletId, { ...tradeOnTheNotice(change), ...exit }));
  },
  ENTRY_ENDED: ({ trade }) => broadcastStoredExecution(trade),
};

export const announceSpotChanges = ({ walletId, orderId, symbol, status, executedQty }: Order, changes: SpotTradeChange[]): void => {
  tellTheScreen(walletId, (socket) => socket.emitOrderUpdate(walletId, { orderId, symbol, status, executedQty }));
  if (changes.length === 0) return;
  binancePriceStreamService.invalidateExecutionCache(symbol);
  for (const change of changes) (announcers[change.kind] as (announced: SpotTradeChange) => void)(change);
};
