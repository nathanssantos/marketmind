import type { USDMClient } from 'binance';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { autoTradingConfig, orders, tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import { createBinanceFuturesClient, getOpenAlgoOrders, getPositions, isPaperWallet } from '../binance/binance-futures-client';
import { getOpenOrders as getBinanceOpenOrders } from '../binance/binance-futures-orders';
import {
  collectPendingEntryOrderIds,
  collectProtectionAlgoOrderIds,
  collectTicketOrderIds,
  isAppOwnAlgoOrder,
  OPEN_ORDER_ROW_STATUS,
} from './order-sync-matching';
import { alertMismatchedOrders, alertOrphanOrders, treatOrphanOrders } from './order-sync-orphans';
import { checkLinkedLegs, linkEmptyLegs, reportProtectionGoneFrom } from './order-sync-protection-legs';
import { belongsToReducedPosition, findReducedPositions, ReducedPositionWaits } from './order-sync-reduced-positions';
import { reconcileOrdersTable } from './order-sync-stale-rows';
import { createEmptyOrderSyncResult, type OrderSyncResult, type OrderSyncServiceStartOptions } from './order-sync-types';

const SYNC_INTERVAL_MS = 30_000;

const readOrdersAndTrades = async (client: USDMClient, walletId: string) => {
  const [trackedExecutions, walletOpenOrderRows, algoOrders, positions, regularOrders] = await Promise.all([
    db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          inArray(tradeExecutions.status, ['open', 'pending']),
          eq(tradeExecutions.marketType, 'FUTURES')
        )
      ),
    db
      .select({ orderId: orders.orderId, type: orders.type, status: orders.status })
      .from(orders)
      .where(and(eq(orders.walletId, walletId), eq(orders.status, OPEN_ORDER_ROW_STATUS))),
    getOpenAlgoOrders(client),
    getPositions(client, { walletId }),
    getBinanceOpenOrders(client),
  ]);
  return { trackedExecutions, walletOpenOrderRows, algoOrders, positions, regularOrders };
};

const countIn = (results: readonly OrderSyncResult[]) => ({
  totalOrphanOrders: results.reduce((sum, r) => sum + r.orphanOrders.length, 0),
  totalMismatchedOrders: results.reduce((sum, r) => sum + r.mismatchedOrders.length, 0),
  totalFixedOrders: results.reduce((sum, r) => sum + r.fixedOrders.length, 0),
  totalCancelledOrphans: results.reduce((sum, r) => sum + r.cancelledOrphans, 0),
});

const warnAboutIssues = (wallet: Wallet, result: OrderSyncResult): void => {
  const hasActionableIssues = result.orphanOrders.length > 0 || result.fixedOrders.length > 0 || result.cancelledOrphans > 0;
  if (!hasActionableIssues) return;
  logger.warn({
    walletId: wallet.id,
    walletName: wallet.name,
    orphanOrders: result.orphanOrders.length,
    fixedOrders: result.fixedOrders.length,
    cancelledOrphans: result.cancelledOrphans,
    orphanOrderDetails: result.orphanOrders,
    fixedOrderDetails: result.fixedOrders,
  }, '[OrderSync] Sync found issues');
};

export class OrderSyncService {
  private isRunning = false;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private autoCancelOrphans = false;
  private autoFixMismatches = false;
  private readonly algoOrdersSeenOpen = new Set<string>();
  private readonly reducedPositionWaits = new ReducedPositionWaits();

  async start(options?: OrderSyncServiceStartOptions): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    this.autoCancelOrphans = options?.autoCancelOrphans ?? false;
    this.autoFixMismatches = options?.autoFixMismatches ?? false;

    this.syncInterval = setInterval(() => {
      void this.syncAllWallets();
    }, SYNC_INTERVAL_MS);

    if (options?.delayFirstSync) {
      setTimeout(() => void this.syncAllWallets(), options.delayFirstSync);
    } else {
      await this.syncAllWallets();
    }
  }

  stop(): void {
    this.isRunning = false;

    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    logger.info('[OrderSync] Service stopped');
  }

  async syncAllWallets(): Promise<OrderSyncResult[]> {
    const results: OrderSyncResult[] = [];

    try {
      const allWallets = await db.select().from(wallets);
      const liveWallets = allWallets.filter(
        (w) =>
          !isPaperWallet(w) &&
          w.apiKeyEncrypted &&
          w.apiSecretEncrypted &&
          w.marketType === 'FUTURES'
      );

      for (const wallet of liveWallets) {
        try {
          const result = await this.syncWallet(wallet);
          results.push(result);
          warnAboutIssues(wallet, result);
        } catch (error) {
          if (error instanceof BinanceIpBannedError) {
            logger.warn({ walletId: wallet.id }, '[OrderSync] Skipping wallet sync - IP banned');
            continue;
          }
          results.push({ ...createEmptyOrderSyncResult(wallet.id), synced: false, errors: [serializeError(error)] });
        }
      }

      const totals = countIn(results);
      const hasFindings = totals.totalOrphanOrders > 0 || totals.totalMismatchedOrders > 0 || totals.totalFixedOrders > 0;
      if (hasFindings && liveWallets.length > 1) {
        logger.info({ walletsChecked: liveWallets.length, ...totals }, '[OrderSync] All wallets sync completed');
      }
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn('[OrderSync] Skipping - IP banned');
        return results;
      }
      logger.error({ error: serializeError(error) }, '[OrderSync] Failed to sync wallets');
    }

    return results;
  }

  async syncWallet(wallet: Wallet): Promise<OrderSyncResult> {
    const result = createEmptyOrderSyncResult(wallet.id);

    try {
      await this.checkWallet(wallet, result);
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn({ walletId: wallet.id }, '[OrderSync] Skipping wallet sync - IP banned');
        return result;
      }
      const errorMsg = serializeError(error);
      result.synced = false;
      result.errors.push(errorMsg);
      logger.error({ walletId: wallet.id, error: errorMsg }, '[OrderSync] Failed to sync wallet orders');
    }

    return result;
  }

  private async checkWallet(wallet: Wallet, result: OrderSyncResult): Promise<void> {
    const [walletConfig] = await db.select({ autoCancelOrphans: autoTradingConfig.autoCancelOrphans })
      .from(autoTradingConfig)
      .where(eq(autoTradingConfig.walletId, wallet.id))
      .limit(1);
    const cancelsOrphans = walletConfig?.autoCancelOrphans ?? this.autoCancelOrphans;
    const shouldFix = this.autoFixMismatches;

    const client = createBinanceFuturesClient(wallet);
    const { trackedExecutions, walletOpenOrderRows, algoOrders, positions, regularOrders } = await readOrdersAndTrades(client, wallet.id);
    const pendingExecutions = trackedExecutions.filter((execution) => execution.status === 'pending');

    await reconcileOrdersTable({
      wallet,
      binanceOpenOrders: regularOrders,
      binanceOpenAlgos: algoOrders,
      pendingExecutions,
      exchangePositionAmounts: new Map(positions.map(({ symbol, positionAmt }) => [symbol, parseFloat(positionAmt)])),
    });

    for (const order of algoOrders) this.algoOrdersSeenOpen.add(order.algoId);

    const openTrades = trackedExecutions.filter((execution) => execution.status === 'open');
    const pendingEntryOrderIds = collectPendingEntryOrderIds(pendingExecutions);
    const openAlgoOrders = algoOrders.filter((order) => !pendingEntryOrderIds.has(order.algoId));
    const symbolsWithPosition = new Set(positions.filter((p) => parseFloat(p.positionAmt) !== 0).map((p) => p.symbol));
    const ticketOrderIds = collectTicketOrderIds(walletOpenOrderRows);
    const protectionAlgoOrderIds = collectProtectionAlgoOrderIds(openTrades);

    const ownOrders = { protectionAlgoOrderIds, pendingEntryOrderIds, ticketOrderIds, symbolsWithPosition };
    const orphans = algoOrders.filter((order) => !isAppOwnAlgoOrder(order, ownOrders));
    await treatOrphanOrders({ wallet, result, orphans, symbolsWithPosition, cancelsOrphans });

    const reducedPositions = findReducedPositions(openTrades, positions);
    this.reducedPositionWaits.count(wallet.id, reducedPositions);
    const legsCheck = { client, openAlgoOrders, algoOrdersSeenOpen: this.algoOrdersSeenOpen };
    if (shouldFix) {
      await reportProtectionGoneFrom({ ...legsCheck, trades: openTrades.filter((trade) => belongsToReducedPosition(trade, reducedPositions)) });
    }

    await checkLinkedLegs({
      ...legsCheck,
      result,
      shouldFix,
      symbolsWithPosition,
      trades: openTrades.filter((trade) => !belongsToReducedPosition(trade, reducedPositions)),
      adoption: {
        orders: openAlgoOrders.filter((order) => !ticketOrderIds.has(order.algoId)),
        linkedAlgoIds: protectionAlgoOrderIds,
      },
    });

    if (shouldFix) await linkEmptyLegs({ result, client, openAlgoOrders: algoOrders, positions, reducedPositions });

    alertOrphanOrders(result, cancelsOrphans);
    alertMismatchedOrders(result);
  }

  async runOnce(options?: { autoCancelOrphans?: boolean; autoFixMismatches?: boolean }): Promise<OrderSyncResult[]> {
    const previousAutoCancelOrphans = this.autoCancelOrphans;
    const previousAutoFixMismatches = this.autoFixMismatches;

    if (options?.autoCancelOrphans !== undefined) {
      this.autoCancelOrphans = options.autoCancelOrphans;
    }
    if (options?.autoFixMismatches !== undefined) {
      this.autoFixMismatches = options.autoFixMismatches;
    }

    const results = await this.syncAllWallets();

    this.autoCancelOrphans = previousAutoCancelOrphans;
    this.autoFixMismatches = previousAutoFixMismatches;
    return results;
  }
}

export const orderSyncService = new OrderSyncService();
