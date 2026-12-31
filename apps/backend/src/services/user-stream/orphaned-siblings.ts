import { calculateTotalFees } from '@marketmind/types';
import { calculatePnl, type PnlCalculationResult } from '@marketmind/utils';
import type { USDMClient } from 'binance';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { getAllTradeFeesForPosition } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { executionWhileOpen } from '../executions/futures-executions';
import { convertStoredEntryFee, quoteAssetOfFuturesSymbol } from '../wallets/commission-in-quote-asset';
import { emitPositionClosedEvents } from '../wallets/wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallets/wallet-snapshot';
import { getWebSocketService } from '../websocket';
import { emitPositionClosedToast } from './emit-position-toast';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { cancelOrdersLinkedDuringTheClose } from './protection-link-write';

const EXIT_REASON_OF_AN_ORPHAN = 'STOP_LOSS';

interface FlatSymbol {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
}

interface OrphanResult extends PnlCalculationResult {
  entryFee: number;
}

const readExitPrice = async ({ apiClient, walletId, symbol }: FlatSymbol, orphan: TradeExecution): Promise<number | null> => {
  try {
    const fees = await getAllTradeFeesForPosition({
      client: apiClient,
      symbol,
      side: orphan.side,
      openedAt: orphan.createdAt.getTime(),
      entryOrderId: orphan.entryOrderId,
      exitOrderId: orphan.exitOrderId,
    });
    return fees && fees.exitPrice > 0 ? fees.exitPrice : null;
  } catch (error) {
    logger.warn({ walletId, symbol, error: serializeError(error) }, '[FuturesUserStream] Failed to fetch trade fees for orphaned siblings');
    return null;
  }
};

const resultOfOrphan = async (apiClient: USDMClient, orphan: TradeExecution, exitPrice: number): Promise<OrphanResult> => {
  const entryPrice = parseFloat(orphan.entryPrice);
  const quantity = parseFloat(orphan.quantity);
  const entryFee = await convertStoredEntryFee(apiClient, orphan);
  const estimatedExitFee = calculateTotalFees(entryPrice * quantity, exitPrice * quantity, { marketType: 'FUTURES' }).exitFee;
  const result = calculatePnl({
    entryPrice,
    exitPrice,
    quantity,
    side: orphan.side,
    marketType: 'FUTURES',
    leverage: orphan.leverage ?? 1,
    accumulatedFunding: parseFloat(orphan.accumulatedFunding ?? '0'),
    ...(entryFee > 0 ? { entryFee, exitFee: estimatedExitFee } : {}),
  });
  return { ...result, entryFee };
};

const closeOrphan = async ({ apiClient, walletId, symbol }: FlatSymbol, orphan: TradeExecution, exitPriceOnExchange: number | null): Promise<void> => {
  const exitPrice = exitPriceOnExchange ?? parseFloat(orphan.entryPrice);
  const { netPnl, pnlPercent, totalFees, entryFee } = await resultOfOrphan(apiClient, orphan, exitPrice);
  const pnl = netPnl + parseFloat(orphan.partialClosePnl ?? '0');

  const [closed] = await db
    .update(tradeExecutions)
    .set({
      status: 'closed',
      exitPrice: exitPrice.toString(),
      closedAt: new Date(),
      pnl: pnl.toString(),
      pnlPercent: pnlPercent.toString(),
      fees: totalFees.toString(),
      entryFee: entryFee.toString(),
      ...(orphan.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(symbol) } : {}),
      exitFee: (totalFees - entryFee).toString(),
      exitSource: 'EXCHANGE_SYNC',
      exitReason: EXIT_REASON_OF_AN_ORPHAN,
      stopLossAlgoId: null,
      stopLossOrderId: null,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      updatedAt: new Date(),
    })
    .where(executionWhileOpen(orphan.id))
    .returning({ id: tradeExecutions.id });
  if (!closed) return;

  cancelOrdersLinkedDuringTheClose(orphan);
  binancePriceStreamService.invalidateExecutionCache(symbol);
  emitPositionClosedEvents({ walletId, execution: orphan, symbol, exitPrice, pnl, pnlPercent, exitReason: EXIT_REASON_OF_AN_ORPHAN });

  const wsService = getWebSocketService();
  if (wsService) {
    emitPositionClosedToast(wsService, walletId, {
      executionId: orphan.id,
      symbol,
      side: orphan.side,
      exitPrice,
      pnl,
      pnlPercent,
      exitReason: EXIT_REASON_OF_AN_ORPHAN,
      source: 'ORPHAN_CLEANUP',
    });
  }

  logger.info(
    { executionId: orphan.id, symbol, exitPrice: exitPrice.toFixed(2), pnl: pnl.toFixed(2) },
    '[FuturesUserStream] Orphaned sibling execution closed (Binance position was zero)'
  );
};

export const closeOrphanedSiblings = async (flat: FlatSymbol, orphans: [TradeExecution, ...TradeExecution[]]): Promise<void> => {
  const { apiClient, walletId, symbol } = flat;
  const protectionOrderCancels = Promise.all(orphans.map((orphan) => cancelStoredProtectionOrders(apiClient, orphan)));
  const exitPriceOnExchange = await readExitPrice(flat, orphans[0]);

  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
  if (wallet) await syncAndBroadcastLiveWalletSnapshot({ db }, wallet, apiClient);

  for (const orphan of orphans) {
    try {
      await closeOrphan(flat, orphan, exitPriceOnExchange);
    } catch (error) {
      logger.error(
        { executionId: orphan.id, symbol, error: serializeError(error) },
        '[FuturesUserStream] Failed to close orphaned sibling execution'
      );
    }
  }

  await protectionOrderCancels;
};
