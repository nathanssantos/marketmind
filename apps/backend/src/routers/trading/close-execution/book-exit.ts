import type { FuturesPosition } from '@marketmind/types';
import { calculateTotalFees } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import type { TradeExecution } from '../../../db/schema';
import { emitPositionClose } from '../../../services/income-events';
import { recordExitOrder } from '../../../services/trading/exit-order-record';
import { bookEntriesAtClosedQuantity, type BookedEntry } from '../../../services/trading/position-to-close';
import { storedEntryFeeInQuoteAsset } from '../../../services/wallets/commission-in-quote-asset';
import { closeExecutionAndBroadcast } from '../../../services/wallets/wallet-broadcast';
import { isLiveBinanceFuturesWallet, refreshLiveBinanceFuturesWalletBalance } from '../../../services/wallets/wallet-snapshot';
import type { ClosedExecution } from './close-summaries';
import { readAfterTheClose } from './describe-close';
import { quantityToClose, type SentExit } from './send-exit';
import type { TradesToClose } from './trades-to-close';

interface TradeToBook {
  trade: TradeExecution;
  stored: BookedEntry;
  booked: BookedEntry;
}

interface BookedTrade {
  trade: TradeExecution;
  margin: number;
  grossPnl: number;
  totalFees: number;
  netPnl: number;
  accumulatedFunding: number;
}

const storedEntryOf = ({ entryPrice, quantity }: TradeExecution): BookedEntry =>
  ({ entryPrice: parseFloat(entryPrice), quantity: parseFloat(quantity) });

const pairWithBookedEntries = (close: TradesToClose, position: FuturesPosition | null, { order }: SentExit): TradeToBook[] => {
  const storedEntries = close.trades.map(storedEntryOf);
  const bookedEntries = position && order
    ? bookEntriesAtClosedQuantity({
        symbol: close.execution.symbol,
        entries: storedEntries,
        closedQuantity: parseFloat(order.executedQty ?? '0') || quantityToClose(close, position),
        exchangeEntryPrice: position.entryPrice,
      })
    : storedEntries;

  return close.trades.map((trade, index) => {
    const stored = storedEntryOf(trade);
    return { trade, stored, booked: bookedEntries[index] ?? stored };
  });
};

const bookTrade = async (close: TradesToClose, { order, exitPrice }: SentExit, { trade, stored, booked }: TradeToBook): Promise<BookedTrade> => {
  const { wallet, marketType, leverage } = close;
  const { entryPrice, quantity } = booked;
  const accumulatedFunding = parseFloat(trade.accumulatedFunding ?? '0');
  const paidEntryFee = storedEntryFeeInQuoteAsset(trade);
  const { exitFee } = calculateTotalFees(0, exitPrice * quantity, { marketType });
  const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
    entryPrice,
    exitPrice,
    quantity,
    side: trade.side,
    marketType,
    leverage: trade.leverage ?? 1,
    accumulatedFunding,
    ...(paidEntryFee > 0 ? { entryFee: paidEntryFee, exitFee } : {}),
  });

  await closeExecutionAndBroadcast(trade, {
    exitPrice,
    exitOrderId: order?.orderId ?? null,
    exitReason: 'MANUAL_CLOSE',
    exitSource: 'MANUAL',
    pnl: netPnl + parseFloat(trade.partialClosePnl ?? '0'),
    pnlPercent,
    fees: totalFees,
    ...(quantity === stored.quantity ? {} : { quantity }),
    ...(entryPrice === stored.entryPrice ? {} : { entryPrice }),
  }, { exchangeReportsBalance: isLiveBinanceFuturesWallet(wallet) });

  return { trade, margin: (entryPrice * quantity) / leverage, grossPnl, totalFees, netPnl, accumulatedFunding };
};

const totalOf = (trades: BookedTrade[], field: 'margin' | 'grossPnl' | 'totalFees' | 'netPnl'): number =>
  trades.reduce((sum, trade) => sum + trade[field], 0);

export const bookExit = async (close: TradesToClose, position: FuturesPosition | null, exit: SentExit): Promise<ClosedExecution> => {
  const { db, userId, wallet, leverage, marketType } = close;
  const { order, exitPrice, protectionCancellation } = exit;
  if (order) await recordExitOrder({ wallet, marketType, order });

  const booked: BookedTrade[] = [];
  for (const trade of pairWithBookedEntries(close, position, exit)) booked.push(await bookTrade(close, exit, trade));

  if (isLiveBinanceFuturesWallet(wallet)) await refreshLiveBinanceFuturesWalletBalance({ db }, wallet);
  await protectionCancellation;

  for (const { trade, grossPnl, totalFees, accumulatedFunding } of booked) {
    await emitPositionClose({ wallet, execution: { id: trade.id, userId, symbol: trade.symbol }, grossPnl, totalFees, accumulatedFunding });
  }

  const margin = totalOf(booked, 'margin');
  const pnl = totalOf(booked, 'netPnl');
  return {
    pnl: pnl.toString(),
    grossPnl: totalOf(booked, 'grossPnl').toString(),
    fees: totalOf(booked, 'totalFees').toString(),
    pnlPercent: (margin > 0 ? (pnl / margin) * 100 : 0).toFixed(2),
    exitOrderId: order?.orderId ?? null,
    exitPrice: exitPrice.toString(),
    leverage: marketType === 'FUTURES' ? leverage : undefined,
    ...await readAfterTheClose(close),
  };
};
