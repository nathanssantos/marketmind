import type { Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import { cancelProtectionOrder } from '../protection/protection-orders';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import { getWebSocketService } from '../websocket';
import type { OrderSyncResult } from './order-sync-types';

interface OrphanOrders {
  wallet: Wallet;
  result: OrderSyncResult;
  orphans: readonly FuturesAlgoOrder[];
  symbolsWithPosition: ReadonlySet<string>;
  cancelsOrphans: boolean;
}

const cancelOrphan = async (wallet: Wallet, { algoId, symbol }: FuturesAlgoOrder): Promise<boolean> => {
  try {
    await cancelProtectionOrder({ wallet, symbol, marketType: 'FUTURES', algoId });
    logger.info({ algoId, symbol }, '[OrderSync] Cancelled orphan order (no position on exchange)');
    return true;
  } catch (cancelError) {
    logger.warn({ algoId, error: serializeError(cancelError) }, '[OrderSync] Failed to cancel orphan order');
    return false;
  }
};

export const treatOrphanOrders = async ({ wallet, result, orphans, symbolsWithPosition, cancelsOrphans }: OrphanOrders): Promise<void> => {
  for (const order of orphans) {
    const { algoId, symbol, type, side, quantity } = order;
    const hasPositionOnExchange = symbolsWithPosition.has(symbol);
    result.orphanOrders.push({ algoId, symbol, type, side, triggerPrice: order.triggerPrice ?? '', quantity, hasPositionOnExchange });
    if (!cancelsOrphans) continue;

    if (hasPositionOnExchange) {
      logger.warn(
        { algoId, symbol },
        '[OrderSync] Orphan order has position on exchange - NOT cancelling (database may be out of sync)'
      );
    } else if (isFuturesClientOrderIdIssuedByTheApp(order.clientAlgoId) && await cancelOrphan(wallet, order)) {
      result.cancelledOrphans++;
    }
  }
};

export const alertOrphanOrders = ({ walletId, orphanOrders, cancelledOrphans }: OrderSyncResult, cancelsOrphans: boolean): void => {
  const dangerousOrphans = orphanOrders.filter((order) => !order.hasPositionOnExchange);
  if (dangerousOrphans.length === 0) return;

  const advice = cancelsOrphans ? `${cancelledOrphans} cancelled automatically.` : 'Manual review recommended.';
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: 'ORPHAN_ORDERS',
    level: 'warning',
    symbol: dangerousOrphans.map(({ symbol }) => symbol).join(', '),
    message: `${dangerousOrphans.length} orphan order(s) found on Binance with no open position. ${advice}`,
    data: { orphanOrders: dangerousOrphans },
    timestamp: Date.now(),
  });
};

export const alertMismatchedOrders = ({ walletId, mismatchedOrders }: OrderSyncResult): void => {
  if (mismatchedOrders.length === 0) return;

  getWebSocketService()?.emitRiskAlert(walletId, {
    type: 'ORDER_MISMATCH',
    level: 'warning',
    symbol: mismatchedOrders.map(({ symbol }) => symbol).join(', '),
    message: `${mismatchedOrders.length} order(s) have mismatched data between database and exchange.`,
    data: { mismatchedOrders },
    timestamp: Date.now(),
  });
};
