import type { OrphanedPositionEntry, PositionSyncResult, UnknownPositionEntry, UpdatedPositionEntry, WalletSyncEntry } from '@marketmind/logger';
import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { STARTUP_CONFIG } from '../constants';
import { db } from '../db';
import { tradeExecutions, wallets, type NewTradeExecution, type TradeExecution, type Wallet } from '../db/schema';
import { roundToDecimals } from '../utils/formatters';
import { BinanceIpBannedError } from './binance-api-cache';
import { withinReadLimit } from './bounded-exchange-call';
import { createBinanceFuturesClient, isPaperWallet, getPositions } from './binance-futures-client';
import { closeEntryAsRead, isSideStillFlat } from './entry-on-the-exchange';
import { logger, serializeError } from './logger';
import { resolveOrphanedExecutionExit, type OrphanedExecutionExit } from './orphaned-execution-exit';
import {
  changedMomentsAgo,
  planEntriesCorrection,
  sideOfPosition,
  writeEntriesCorrection,
  type OpenEntriesOnSide,
  type ResizedEntry,
} from './position-sync-open-entries';
import { PendingEntryWaits } from './position-sync-pending-entries';
import { type SyncResult, createEmptySyncResult, createFailedSyncResult, processIntentOrderForAdoptedPosition } from './position-sync-helpers';
import { isAutomaticEntryInProgress } from './trading/automatic-entry-claims';
import { cancelStoredProtectionOrders } from './user-stream/orders-after-close';
import { settleSizeToConfirm } from './user-stream/size-to-confirm';
import { broadcastStoredExecution } from './stored-execution-broadcast';
import { emitPositionClosedEvents } from './wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot } from './wallet-snapshot';
import { outputPositionSyncResults } from './watcher-batch-logger';
import { getWebSocketService } from './websocket';

const STORED_PRICE_DECIMALS = 8;
const OPPOSITE_SIDE: Record<PositionSide, PositionSide> = { LONG: 'SHORT', SHORT: 'LONG' };

const sideKey = (symbol: string, side: PositionSide): string => `${symbol}:${side}`;

const groupBySide = (entries: ReadonlyArray<TradeExecution>): Map<string, TradeExecution[]> => {
  const entriesBySide = new Map<string, TradeExecution[]>();
  for (const entry of entries) {
    const key = sideKey(entry.symbol, entry.side);
    entriesBySide.set(key, [...(entriesBySide.get(key) ?? []), entry]);
  }
  return entriesBySide;
};

const exitReasonOf = ({ exitPrice }: OrphanedExecutionExit): string => (exitPrice > 0 ? 'ORPHANED_POSITION' : 'SYNC_INCOMPLETE');

const closingColumnsOf = (exit: OrphanedExecutionExit): Partial<typeof tradeExecutions.$inferInsert> => {
  const { exitPrice, pnl, pnlPercent, totalFees, entryFee, entryFeeAsset, exitFee } = exit;
  return {
    status: 'closed',
    exitSource: 'SYNC',
    exitReason: exitReasonOf(exit),
    exitPrice: exitPrice > 0 ? exitPrice.toString() : null,
    pnl: pnl !== 0 ? pnl.toString() : null,
    pnlPercent: pnlPercent !== 0 ? pnlPercent.toString() : null,
    fees: totalFees > 0 ? totalFees.toString() : null,
    entryFee: entryFee > 0 ? entryFee.toString() : null,
    commissionAsset: entryFeeAsset,
    exitFee: exitFee > 0 ? exitFee.toString() : null,
    stopLossAlgoId: null,
    stopLossOrderId: null,
    takeProfitAlgoId: null,
    takeProfitOrderId: null,
    closedAt: new Date(),
    updatedAt: new Date(),
  };
};

const cancelRestingAddsOfTheApp = async (wallet: Wallet, client: USDMClient, { id, symbol }: TradeExecution): Promise<void> => {
  const walletId = wallet.id;
  try {
    const openTrades = await db
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      )
      .limit(1);
    if (openTrades.length > 0 || (await getPositions(client, { symbol, walletId })).length > 0) {
      logger.info({ walletId, symbol, executionId: id }, '[PositionSync] The symbol is held again after a close — its resting orders were left in place');
      return;
    }

    const { cancelPendingEntryOrders } = await import('./user-stream/handle-account-events');
    const { cancelRestingOrdersOfTheApp } = await import('./user-stream/position-lifecycle');
    await cancelPendingEntryOrders({ connections: new Map([[walletId, { apiClient: client }]]), getCachedWallet: async () => wallet }, walletId, symbol, id);
    await cancelRestingOrdersOfTheApp(client, walletId, symbol);
  } catch (error) {
    logger.warn({ walletId, symbol, executionId: id, error: serializeError(error) }, '[PositionSync] Resting orders of a closed position not cancelled');
  }
};

const scheduleProtectionResize = async (resizedRow: TradeExecution, oldQuantity: number): Promise<void> => {
  const { id, walletId, symbol, quantity, stopLoss, takeProfit } = resizedRow;
  if (!stopLoss && !takeProfit) return;
  const { binanceFuturesUserStreamService } = await import('./binance-futures-user-stream');
  binanceFuturesUserStreamService.scheduleDebouncedSlTpUpdate(id, walletId, symbol, { sizeIncreased: parseFloat(quantity) > oldQuantity });
};

const liquidationPriceMoved = (stored: string | null, reported: string | undefined): reported is string => {
  const reportedPrice = parseFloat(reported ?? '');
  if (!Number.isFinite(reportedPrice)) return false;
  return roundToDecimals(reportedPrice, STORED_PRICE_DECIMALS) !== roundToDecimals(parseFloat(stored ?? '0'), STORED_PRICE_DECIMALS);
};

const storeUnlessTheSideIsOpen = (
  entry: NewTradeExecution & { side: PositionSide },
): Promise<{ adopted: TradeExecution | null; alreadyOpen: string | null }> =>
  db.transaction(async (transaction) => {
    const { walletId, symbol, side } = entry;
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${`adoption:${walletId}:${symbol}`}))`);
    const [open] = await transaction
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, side),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      )
      .limit(1);
    if (open) return { adopted: null, alreadyOpen: open.id };
    const [adopted] = await transaction.insert(tradeExecutions).values(entry).returning();
    return { adopted: adopted ?? null, alreadyOpen: null };
  });

const correctExecutionAsRead = async (
  executionAsRead: TradeExecution,
  correction: Record<string, unknown>,
): Promise<TradeExecution | null> => {
  const [corrected] = await db
    .update(tradeExecutions)
    .set(correction)
    .where(
      and(
        eq(tradeExecutions.id, executionAsRead.id),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.quantity, executionAsRead.quantity),
        eq(tradeExecutions.entryPrice, executionAsRead.entryPrice),
        executionAsRead.leverage === null
          ? isNull(tradeExecutions.leverage)
          : eq(tradeExecutions.leverage, executionAsRead.leverage),
        executionAsRead.liquidationPrice === null
          ? isNull(tradeExecutions.liquidationPrice)
          : eq(tradeExecutions.liquidationPrice, executionAsRead.liquidationPrice),
      ),
    )
    .returning();

  return corrected ?? null;
};

export const refreshStoredLiquidationPrice = async (
  executionAsRead: TradeExecution,
  exchangeLiquidationPrice: string,
): Promise<TradeExecution | null> => {
  const [refreshed] = await db
    .update(tradeExecutions)
    .set({ liquidationPrice: exchangeLiquidationPrice, updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, executionAsRead.id),
        eq(tradeExecutions.status, 'open'),
        executionAsRead.liquidationPrice === null
          ? isNull(tradeExecutions.liquidationPrice)
          : eq(tradeExecutions.liquidationPrice, executionAsRead.liquidationPrice),
      ),
    )
    .returning();

  if (!refreshed) return null;

  getWebSocketService()?.emitPositionUpdate(executionAsRead.walletId, refreshed);
  return refreshed;
};

export class PositionSyncService {
  private isRunning = false;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private readonly pendingEntryWaits = new PendingEntryWaits();

  async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    logger.trace('[PositionSync] Starting Position Sync service');

    void this.syncAllWallets();

    this.syncInterval = setInterval(() => {
      void this.syncAllWallets();
    }, STARTUP_CONFIG.POSITION_SYNC_INTERVAL_MS);
  }

  stop(): void {
    this.isRunning = false;

    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    logger.info('[PositionSync] Service stopped');
  }

  async syncAllWallets(): Promise<SyncResult[]> {
    const startTime = new Date();
    const results: SyncResult[] = [];
    const walletSummaries: WalletSyncEntry[] = [];
    const allOrphaned: OrphanedPositionEntry[] = [];
    const allUnknown: UnknownPositionEntry[] = [];
    const allUpdated: UpdatedPositionEntry[] = [];

    try {
      const allWallets = await db.select().from(wallets);
      const liveWallets = allWallets.filter(
        (w) =>
          !isPaperWallet(w) &&
          w.apiKeyEncrypted &&
          w.apiSecretEncrypted &&
          w.marketType === 'FUTURES'
      );

      const syncResults = await Promise.allSettled(
        liveWallets.map(async (wallet) => {
          const result = await this.syncWallet(wallet);
          return { wallet, result };
        })
      );

      for (const settledResult of syncResults) {
        if (settledResult.status === 'fulfilled') {
          const { wallet, result } = settledResult.value;
          results.push(result);

          walletSummaries.push({
            walletId: wallet.id,
            walletName: wallet.name,
            synced: result.synced,
            orphanedCount: result.changes.orphanedPositions.length,
            unknownCount: result.changes.unknownPositions.length,
            updatedCount: result.changes.updatedPositions.length,
            error: result.errors[0],
          });

          if (result.detailedOrphaned) allOrphaned.push(...result.detailedOrphaned);
          if (result.detailedUnknown) allUnknown.push(...result.detailedUnknown);
          if (result.detailedUpdated) allUpdated.push(...result.detailedUpdated);
        } else {
          const wallet = liveWallets[syncResults.indexOf(settledResult)];
          if (!wallet) continue;
          const errorMsg = serializeError(settledResult.reason);
          results.push(createFailedSyncResult(wallet.id, errorMsg));

          walletSummaries.push({
            walletId: wallet.id,
            walletName: wallet.name,
            synced: false,
            orphanedCount: 0,
            unknownCount: 0,
            updatedCount: 0,
            error: errorMsg,
          });
        }
      }

      const syncResult: PositionSyncResult = {
        startTime,
        endTime: new Date(),
        walletsChecked: liveWallets.length,
        totalOrphaned: allOrphaned.length,
        totalUnknown: allUnknown.length,
        totalUpdated: allUpdated.length,
        walletSummaries,
        orphanedPositions: allOrphaned,
        unknownPositions: allUnknown,
        updatedPositions: allUpdated,
      };

      outputPositionSyncResults(syncResult);
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn('[PositionSync] Skipping - IP banned');
        return results;
      }
      logger.error(
        { error: serializeError(error) },
        '[PositionSync] Failed to sync wallets'
      );
    }

    return results;
  }

  private async announceClosedEntry({ wallet, client, entry, exit, result }: {
    wallet: Wallet;
    client: USDMClient;
    entry: TradeExecution;
    exit: OrphanedExecutionExit;
    result: SyncResult;
  }): Promise<void> {
    const { exitPrice, pnl, pnlPercent } = exit;
    result.changes.orphanedPositions.push(entry.id);
    result.detailedOrphaned?.push({
      walletId: wallet.id,
      executionId: entry.id,
      symbol: entry.symbol,
      side: entry.side,
      entryPrice: parseFloat(entry.entryPrice),
      exitPrice,
      quantity: parseFloat(entry.quantity),
      pnl,
      pnlPercent,
    });

    if (exitPrice > 0) {
      const walletSnapshot = await syncAndBroadcastLiveWalletSnapshot({ db }, wallet, client);
      result.changes.balanceUpdated ||= walletSnapshot !== null;
    }

    emitPositionClosedEvents({
      walletId: wallet.id,
      execution: entry,
      symbol: entry.symbol,
      exitPrice: exitPrice > 0 ? exitPrice : 0,
      pnl,
      pnlPercent,
      exitReason: exitReasonOf(exit),
    });
  }

  private async syncSeveralOpenEntries({ wallet, result, ...onSide }: OpenEntriesOnSide & { wallet: Wallet; result: SyncResult }): Promise<void> {
    const { client, symbol, side, entries, position } = onSide;
    const correction = await planEntriesCorrection(onSide);
    let remaining = entries;

    if (correction) {
      const { written, closed, resizedRow } = await writeEntriesCorrection({
        ...onSide,
        correction,
        closingColumns: ({ exit }) => closingColumnsOf(exit),
      });
      if (!written) {
        logger.info({ walletId: wallet.id, symbol, side }, '[PositionSync] Open entries changed since the snapshot — correction skipped');
        return;
      }

      for (const { entry, exit } of closed) {
        await cancelStoredProtectionOrders(client, entry);
        await this.announceClosedEntry({ wallet, client, entry, exit, result });
      }
      if (correction.resized && resizedRow) await this.announceResizedEntry({ wallet, resized: correction.resized, resizedRow, result });

      const usedUpIds = new Set(closed.map(({ entry }) => entry.id));
      remaining = entries.filter(({ id }) => !usedUpIds.has(id)).map((entry) => (entry.id === resizedRow?.id ? resizedRow : entry));
    }

    for (const entry of remaining) await this.refreshLeverageAndLiquidation({ wallet, entry, position, result });
  }

  private async announceResizedEntry({ wallet, resized, resizedRow, result }: {
    wallet: Wallet;
    resized: ResizedEntry;
    resizedRow: TradeExecution;
    result: SyncResult;
  }): Promise<void> {
    const { entry, quantity, quantityWithoutResult } = resized;
    const { symbol, side } = entry;
    const oldQuantity = parseFloat(entry.quantity);
    result.changes.updatedPositions.push(entry.id);
    result.detailedUpdated?.push({ walletId: wallet.id, executionId: entry.id, symbol, field: 'Quantity', oldValue: oldQuantity, newValue: quantity });
    if (quantityWithoutResult > 0) {
      logger.warn(
        { walletId: wallet.id, symbol, side, executionId: entry.id, quantityWithoutResult },
        '[PositionSync] Part of an entry was closed on the exchange — quantity reduced, no profit or loss booked for that part',
      );
    }

    getWebSocketService()?.emitPositionUpdate(wallet.id, resizedRow);
    await scheduleProtectionResize(resizedRow, oldQuantity);
  }

  private async refreshLeverageAndLiquidation({ wallet, entry, position, result }: {
    wallet: Wallet;
    entry: TradeExecution;
    position: FuturesPosition;
    result: SyncResult;
  }): Promise<void> {
    const liquidationPrice = position.liquidationPrice?.toString();
    const oldLeverage = entry.leverage ?? 1;
    const leverage = Number(position.leverage) || 1;
    if (oldLeverage === leverage) {
      if (liquidationPriceMoved(entry.liquidationPrice, liquidationPrice)) await refreshStoredLiquidationPrice(entry, liquidationPrice);
      return;
    }

    const corrected = await correctExecutionAsRead(entry, { leverage, liquidationPrice, updatedAt: new Date() });
    if (!corrected) return;
    if (!result.changes.updatedPositions.includes(entry.id)) result.changes.updatedPositions.push(entry.id);
    result.detailedUpdated?.push({ walletId: wallet.id, executionId: entry.id, symbol: entry.symbol, field: 'Leverage', oldValue: oldLeverage, newValue: leverage });
    getWebSocketService()?.emitPositionUpdate(wallet.id, corrected);
  }

  async adoptPositionOf({ wallet, symbol }: { wallet: Wallet; symbol: string }): Promise<void> {
    const walletId = wallet.id;
    try {
      const client = createBinanceFuturesClient(wallet);
      const [storedEntries, positions] = await Promise.all([
        db
          .select({ id: tradeExecutions.id })
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, walletId),
              eq(tradeExecutions.symbol, symbol),
              inArray(tradeExecutions.status, ['open', 'pending']),
              eq(tradeExecutions.marketType, 'FUTURES'),
            ),
          )
          .limit(1),
        withinReadLimit(getPositions(client, { symbol, walletId })),
      ]);
      const position = positions.find((candidate) => candidate.symbol === symbol && parseFloat(candidate.positionAmt) !== 0);
      if (!position || storedEntries.length > 0 || isAutomaticEntryInProgress({ walletId, symbol })) {
        logger.info({ walletId, symbol, storedEntry: storedEntries[0]?.id }, '[PositionSync] Position not adopted right away — left to the next pass');
        return;
      }
      await this.adoptUnknownPosition({ wallet, client, position });
    } catch (error) {
      logger.warn({ walletId, symbol, error: serializeError(error) }, '[PositionSync] Position not adopted right away — left to the next pass');
    }
  }

  private async adoptUnknownPosition({ wallet, client, position }: { wallet: Wallet; client: USDMClient; position: FuturesPosition }): Promise<void> {
    const { symbol } = position;
    const side = sideOfPosition(position);
    const positionAmt = parseFloat(String(position.positionAmt));
    const entryPrice = parseFloat(String(position.entryPrice));
    const notionalValue = Math.abs(positionAmt * entryPrice);
    const executionId = `exec-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    try {
      const { adopted, alreadyOpen } = await storeUnlessTheSideIsOpen({
        id: executionId,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol,
        side,
        entryPrice: entryPrice.toString(),
        quantity: Math.abs(positionAmt).toFixed(8),
        openedAt: new Date(),
        status: 'open',
        entryOrderType: 'MARKET',
        marketType: 'FUTURES',
        leverage: position.leverage || 1,
        highestPriceSinceEntry: entryPrice.toString(),
        lowestPriceSinceEntry: entryPrice.toString(),
        exitSource: 'MANUAL',
      });
      if (!adopted) {
        logger.info({ walletId: wallet.id, symbol, side, existing: alreadyOpen }, '[PositionSync] Skipped unknown-position insert — the side was stored as open meanwhile');
        return;
      }
      broadcastStoredExecution(adopted);

      logger.info(
        { walletId: wallet.id, symbol, executionId, side, positionAmt, entryPrice, notionalValue: notionalValue.toFixed(2) },
        '[PositionSync] Adopted unknown position into DB'
      );

      getWebSocketService()?.emitRiskAlert(wallet.id, {
        type: 'UNKNOWN_POSITION',
        level: 'warning',
        symbol,
        message: `Unknown position adopted: ${symbol} ${side} ${Math.abs(positionAmt)} qty ($${notionalValue.toFixed(2)}) - now tracked as ${executionId}.`,
        data: {
          positionAmt: position.positionAmt,
          entryPrice: position.entryPrice,
          unrealizedPnl: position.unrealizedPnl,
          leverage: position.leverage,
          marginType: position.marginType,
          executionId,
        },
        timestamp: Date.now(),
      });

      await processIntentOrderForAdoptedPosition({
        wallet,
        walletId: wallet.id,
        client,
        symbol,
        side,
        positionAmt,
        positionSide: String(position.positionSide),
        executionId,
      });
    } catch (adoptError) {
      logger.error(
        { walletId: wallet.id, symbol, positionAmt, error: serializeError(adoptError) },
        '[PositionSync] Failed to adopt unknown position'
      );
    }
  }

  async syncWallet(wallet: Wallet): Promise<SyncResult> {
    const result = createEmptySyncResult(wallet.id);
    const sync = this.pendingEntryWaits.startSync(wallet.id);

    try {
      const client = createBinanceFuturesClient(wallet);
      const readStartedAt = Date.now();

      const [dbOpenPositions, exchangePositions] = await Promise.all([
        db
          .select()
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, wallet.id),
              eq(tradeExecutions.status, 'open'),
              eq(tradeExecutions.marketType, 'FUTURES')
            )
          ),
        getPositions(client, { walletId: wallet.id }),
      ]);

      const exchangePositionsBySide = new Map<string, FuturesPosition>(
        exchangePositions.map((p) => [sideKey(p.symbol, sideOfPosition(p)), p])
      );
      const openEntriesBySide = groupBySide(dbOpenPositions);

      const sidesWithOpenEntries = new Set<string>();
      for (const dbPosition of dbOpenPositions) {
        const key = sideKey(dbPosition.symbol, dbPosition.side);
        const exchangePosition = exchangePositionsBySide.get(key);
        const openEntries = openEntriesBySide.get(key) ?? [dbPosition];

        const oppositeKey = sideKey(dbPosition.symbol, OPPOSITE_SIDE[dbPosition.side]);
        const oppositePosition = exchangePositionsBySide.get(oppositeKey);
        if (!exchangePosition && oppositePosition?.positionSide === 'BOTH' && changedMomentsAgo(oppositePosition)) {
          sidesWithOpenEntries.add(oppositeKey);
          logger.info(
            { walletId: wallet.id, executionId: dbPosition.id, symbol: dbPosition.symbol, side: dbPosition.side },
            '[PositionSync] Position changed side moments ago — left to the user stream',
          );
          continue;
        }

        if (!exchangePosition) {
          if (dbPosition.openedAt.getTime() >= readStartedAt) {
            logger.info(
              { walletId: wallet.id, executionId: dbPosition.id, symbol: dbPosition.symbol },
              '[PositionSync] Entry opened while the exchange was being read — left to the next pass',
            );
            continue;
          }

          let exit: OrphanedExecutionExit = {
            exitPrice: 0, pnl: 0, pnlPercent: 0, totalFees: 0, entryFee: parseFloat(dbPosition.entryFee ?? '0'), entryFeeAsset: dbPosition.commissionAsset, exitFee: 0,
          };

          try {
            exit = await resolveOrphanedExecutionExit(client, dbPosition);

            if (exit.exitPrice <= 0) {
              // Previous behaviour fell back to the CURRENT mark price as
              // the orphan's exit price. That's catastrophic for stop-loss
              // / take-profit fills: the price spikes briefly to trigger
              // the order, fills the position, then mean-reverts within
              // seconds. By the time position-sync runs (every 30s), mark
              // price is already back near entry — so a $200 LOSS got
              // booked as a $179 PROFIT (incident 2026-05-07T23:38).
              //
              // Better to leave exitPrice / pnl null and book the exec as
              // 'SYNC_INCOMPLETE'; the reconcile-execs-with-binance.ts
              // maintenance script can backfill from real fills later.
              logger.warn(
                { walletId: wallet.id, symbol: dbPosition.symbol, executionId: dbPosition.id, entryOrderId: dbPosition.entryOrderId, exitOrderId: dbPosition.exitOrderId },
                '[PositionSync] Could not derive exit price from Binance trades — leaving exec SYNC_INCOMPLETE (run reconcile script to backfill)',
              );
            }
          } catch (error) {
            logger.warn(
              { walletId: wallet.id, symbol: dbPosition.symbol, error: serializeError(error) },
              '[PositionSync] Failed to fetch mark price for orphaned position PnL calculation'
            );
          }

          if (!(await isSideStillFlat(client, dbPosition))) {
            logger.info(
              { walletId: wallet.id, executionId: dbPosition.id, symbol: dbPosition.symbol },
              '[PositionSync] Position not confirmed as gone — entry and its protection left as they are',
            );
            continue;
          }

          const closedEntry = await closeEntryAsRead(dbPosition, closingColumnsOf(exit));
          if (!closedEntry) {
            logger.info(
              { walletId: wallet.id, executionId: dbPosition.id, symbol: dbPosition.symbol },
              '[PositionSync] Orphaned execution was closed or changed by another path meanwhile — left as it is',
            );
            continue;
          }

          await cancelStoredProtectionOrders(client, closedEntry);
          await this.announceClosedEntry({ wallet, client, entry: closedEntry, exit, result });
          await cancelRestingAddsOfTheApp(wallet, client, closedEntry);
        } else {
          if (sidesWithOpenEntries.has(key)) continue;
          sidesWithOpenEntries.add(key);

          const isExplainedByAPendingEntry = (): Promise<boolean> => this.pendingEntryWaits.explains({
            walletId: wallet.id, cycle: this.pendingEntryWaits.numberCycle(sync), client, symbol: dbPosition.symbol, side: dbPosition.side,
          });

          if (openEntries.length > 1) {
            await this.syncSeveralOpenEntries({
              wallet,
              result,
              walletId: wallet.id,
              client,
              symbol: dbPosition.symbol,
              side: dbPosition.side,
              entries: openEntries,
              position: exchangePosition,
              isExplainedByAPendingEntry,
            });
            continue;
          }

          const dbQty = parseFloat(dbPosition.quantity);
          const exchangeQty = Math.abs(parseFloat(String(exchangePosition.positionAmt)));
          const dbEntryPrice = parseFloat(dbPosition.entryPrice);
          const exchangeEntryPrice = parseFloat(String(exchangePosition.entryPrice));
          const dbLeverage = dbPosition.leverage ?? 1;
          const exchangeLeverage = Number(exchangePosition.leverage) || 1;

          const quantityDiffers = Math.abs(dbQty - exchangeQty) > 0.00001;
          const isLeftToTheStream = changedMomentsAgo(exchangePosition)
            || (quantityDiffers && exchangeQty > dbQty && (await isExplainedByAPendingEntry()));
          const qtyChanged = !isLeftToTheStream && quantityDiffers;
          const priceChanged = !isLeftToTheStream && Math.abs(dbEntryPrice - exchangeEntryPrice) > 0.01;
          const exchangeLiqPrice = exchangePosition.liquidationPrice?.toString();
          const liqPriceMissing = !dbPosition.liquidationPrice && !!exchangeLiqPrice;
          // Reconcile leverage too — handles execs created before the
          // V3 leverage-storage fix landed (those rows have leverage=1
          // even though the position is running at e.g. 10× on Binance).
          // Without this, the chart's PnL% line keeps showing the raw
          // notional move on a leveraged position until the position
          // is closed and re-opened.
          const leverageChanged = exchangeLeverage > 0 && dbLeverage !== exchangeLeverage;

          if (qtyChanged || priceChanged || liqPriceMissing || leverageChanged) {
            const updateSet: Record<string, unknown> = {
              liquidationPrice: exchangeLiqPrice,
              updatedAt: new Date(),
            };
            if (qtyChanged) updateSet['quantity'] = exchangeQty.toString();
            if (priceChanged) updateSet['entryPrice'] = exchangeEntryPrice.toString();
            if (leverageChanged) updateSet['leverage'] = exchangeLeverage;

            const corrected = await correctExecutionAsRead(dbPosition, updateSet);
            if (!corrected) {
              logger.info(
                { walletId: wallet.id, executionId: dbPosition.id, symbol: dbPosition.symbol },
                '[PositionSync] Execution changed since the snapshot — correction skipped',
              );
              continue;
            }

            result.changes.updatedPositions.push(dbPosition.id);

            if (qtyChanged) {
              result.detailedUpdated?.push({
                walletId: wallet.id,
                executionId: dbPosition.id,
                symbol: dbPosition.symbol,
                field: 'Quantity',
                oldValue: dbQty,
                newValue: exchangeQty,
              });
            }
            if (priceChanged) {
              result.detailedUpdated?.push({
                walletId: wallet.id,
                executionId: dbPosition.id,
                symbol: dbPosition.symbol,
                field: 'Entry Price',
                oldValue: dbEntryPrice,
                newValue: exchangeEntryPrice,
              });
            }
            if (leverageChanged) {
              result.detailedUpdated?.push({
                walletId: wallet.id,
                executionId: dbPosition.id,
                symbol: dbPosition.symbol,
                field: 'Leverage',
                oldValue: dbLeverage,
                newValue: exchangeLeverage,
              });
            }

            // Push the corrected exec to the renderer so the chart
            // line and Portfolio panel update without waiting for the
            // next tRPC poll.
            getWebSocketService()?.emitPositionUpdate(wallet.id, corrected);
            if (qtyChanged) await scheduleProtectionResize(corrected, dbQty);
          } else if (liquidationPriceMoved(dbPosition.liquidationPrice, exchangeLiqPrice)) {
            await refreshStoredLiquidationPrice(dbPosition, exchangeLiqPrice);
          }
          await settleSizeToConfirm({ walletId: wallet.id, symbol: dbPosition.symbol, readStartedAt });
        }
      }

      const cycle = this.pendingEntryWaits.numberCycle(sync);

      for (const position of exchangePositionsBySide.values()) {
        const { symbol } = position;
        const positionAmt = parseFloat(String(position.positionAmt));
        const side = sideOfPosition(position);
        if (sidesWithOpenEntries.has(sideKey(symbol, side))) continue;
        if (isAutomaticEntryInProgress({ walletId: wallet.id, symbol })) continue;
        if (await this.pendingEntryWaits.explains({ walletId: wallet.id, cycle, client, symbol, side })) continue;

        result.changes.unknownPositions.push(symbol);
        result.detailedUnknown?.push({
          walletId: wallet.id,
          symbol,
          positionAmt,
          entryPrice: parseFloat(String(position.entryPrice)),
          unrealizedPnl: parseFloat(String(position.unrealizedPnl || 0)),
          leverage: position.leverage || 1,
          marginType: position.marginType || 'ISOLATED',
        });
        await this.adoptUnknownPosition({ wallet, client, position });
      }
    } catch (error) {
      if (error instanceof BinanceIpBannedError) {
        logger.warn({ walletId: wallet.id }, '[PositionSync] Skipping wallet sync - IP banned');
        return result;
      }
      const errorMsg = serializeError(error);
      result.synced = false;
      result.errors.push(errorMsg);
      logger.error(
        { walletId: wallet.id, walletName: wallet.name, error: errorMsg },
        '[PositionSync] Failed to sync wallet positions'
      );
    } finally {
      this.pendingEntryWaits.endSync(sync);
    }

    return result;
  }
}

export const positionSyncService = new PositionSyncService();
