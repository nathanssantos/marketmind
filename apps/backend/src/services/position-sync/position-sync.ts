import type { OrphanedPositionEntry, PositionSyncResult, UnknownPositionEntry, UpdatedPositionEntry, WalletSyncEntry } from '@marketmind/logger';
import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, inArray } from 'drizzle-orm';
import { STARTUP_CONFIG } from '../../constants';
import { db } from '../../db';
import { tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { outputPositionSyncResults } from '../auto-trading/watcher-batch-logger';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import { createBinanceFuturesClient, getPositions, isPaperWallet } from '../binance/binance-futures-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { isAutomaticEntryInProgress } from '../trading/automatic-entry-claims';
import { settleSizeToConfirm } from '../user-stream/size-to-confirm';
import { correctOnlyEntry } from './entry-correction';
import { closeEntryGoneFromExchange } from './entry-gone-from-exchange';
import { createEmptySyncResult, createFailedSyncResult, takeIntendedEntry, type SyncResult } from './position-sync-helpers';
import { changedMomentsAgo, sideOfPosition } from './position-sync-open-entries';
import { PendingEntryWaits, type WalletSync } from './position-sync-pending-entries';
import { syncSeveralOpenEntries } from './several-entries';
import { adoptUnknownPosition } from './unknown-position';

const OPPOSITE_SIDE: Record<PositionSide, PositionSide> = { LONG: 'SHORT', SHORT: 'LONG' };

const sideKey = (symbol: string, side: PositionSide): string => `${symbol}:${side}`;

const groupBySide = (entries: readonly TradeExecution[]): Map<string, TradeExecution[]> => {
  const entriesBySide = new Map<string, TradeExecution[]>();
  for (const entry of entries) {
    const key = sideKey(entry.symbol, entry.side);
    entriesBySide.set(key, [...(entriesBySide.get(key) ?? []), entry]);
  }
  return entriesBySide;
};

interface SyncPass {
  wallet: Wallet;
  client: USDMClient;
  result: SyncResult;
  sync: WalletSync;
  readStartedAt: number;
  positionBySide: ReadonlyMap<string, FuturesPosition>;
  entriesBySide: ReadonlyMap<string, TradeExecution[]>;
  sidesWithOpenEntries: Set<string>;
}

const readOpenEntriesAndPositions = (client: USDMClient, walletId: string): Promise<[TradeExecution[], FuturesPosition[]]> =>
  Promise.all([
    db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES')
        )
      ),
    getPositions(client, { walletId }),
  ]);

const summarise = ({ id: walletId, name: walletName }: Wallet, { synced, changes, errors }: SyncResult): WalletSyncEntry => ({
  walletId,
  walletName,
  synced,
  orphanedCount: changes.orphanedPositions.length,
  unknownCount: changes.unknownPositions.length,
  updatedCount: changes.updatedPositions.length,
  error: errors[0],
});

export class PositionSyncService {
  private isRunning = false;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private readonly pendingEntryWaits = new PendingEntryWaits();

  start(): Promise<void> {
    if (!this.isRunning) this.startSyncing();
    return Promise.resolve();
  }

  private startSyncing(): void {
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

      const syncResults = await Promise.allSettled(liveWallets.map((wallet) => this.syncWallet(wallet)));

      for (const [index, wallet] of liveWallets.entries()) {
        const settledResult = syncResults[index];
        if (!settledResult) continue;
        const result = settledResult.status === 'fulfilled'
          ? settledResult.value
          : createFailedSyncResult(wallet.id, serializeError(settledResult.reason));
        results.push(result);
        walletSummaries.push(summarise(wallet, result));
        allOrphaned.push(...(result.detailedOrphaned ?? []));
        allUnknown.push(...(result.detailedUnknown ?? []));
        allUpdated.push(...(result.detailedUpdated ?? []));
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
      if (await takeIntendedEntry({ wallet, client, position })) return;
      await adoptUnknownPosition({ wallet, client, position });
    } catch (error) {
      logger.warn({ walletId, symbol, error: serializeError(error) }, '[PositionSync] Position not adopted right away — left to the next pass');
    }
  }

  async syncWallet(wallet: Wallet): Promise<SyncResult> {
    const result = createEmptySyncResult(wallet.id);
    const sync = this.pendingEntryWaits.startSync(wallet.id);

    try {
      await this.syncEntriesAndPositions(wallet, { result, sync });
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

  private async syncEntriesAndPositions(wallet: Wallet, { result, sync }: Pick<SyncPass, 'result' | 'sync'>): Promise<void> {
    const client = createBinanceFuturesClient(wallet);
    const readStartedAt = Date.now();
    const [openEntries, positions] = await readOpenEntriesAndPositions(client, wallet.id);

    const pass: SyncPass = {
      wallet,
      client,
      result,
      sync,
      readStartedAt,
      positionBySide: new Map(positions.map((p) => [sideKey(p.symbol, sideOfPosition(p)), p])),
      entriesBySide: groupBySide(openEntries),
      sidesWithOpenEntries: new Set(),
    };
    for (const entry of openEntries) await this.syncOpenEntry(pass, entry);

    const cycle = this.pendingEntryWaits.numberCycle(sync);
    for (const [key, position] of pass.positionBySide) {
      if (!pass.sidesWithOpenEntries.has(key)) await this.syncPositionWithoutEntry(pass, { position, cycle });
    }
  }

  private async syncOpenEntry(pass: SyncPass, entry: TradeExecution): Promise<void> {
    const { wallet, client, result, readStartedAt, positionBySide, entriesBySide, sidesWithOpenEntries } = pass;
    const { symbol, side } = entry;
    const key = sideKey(symbol, side);
    const position = positionBySide.get(key);

    if (!position) {
      const oppositeKey = sideKey(symbol, OPPOSITE_SIDE[side]);
      const oppositePosition = positionBySide.get(oppositeKey);
      if (oppositePosition?.positionSide === 'BOTH' && changedMomentsAgo(oppositePosition)) {
        sidesWithOpenEntries.add(oppositeKey);
        logger.info(
          { walletId: wallet.id, executionId: entry.id, symbol, side },
          '[PositionSync] Position changed side moments ago — left to the user stream',
        );
        return;
      }

      await closeEntryGoneFromExchange({ wallet, client, entry, readStartedAt, result });
      return;
    }

    if (sidesWithOpenEntries.has(key)) return;
    sidesWithOpenEntries.add(key);

    const isExplainedByAPendingEntry = (): Promise<boolean> =>
      this.pendingEntryWaits.explains({ walletId: wallet.id, cycle: this.pendingEntryWaits.numberCycle(pass.sync), client, symbol, side });
    const entries = entriesBySide.get(key) ?? [entry];
    if (entries.length > 1) {
      await syncSeveralOpenEntries({ wallet, result, walletId: wallet.id, client, symbol, side, entries, position, isExplainedByAPendingEntry });
      return;
    }

    if (await correctOnlyEntry({ entry, position, result, isExplainedByAPendingEntry }) === 'CHANGED_MEANWHILE') return;
    await settleSizeToConfirm({ walletId: wallet.id, symbol, readStartedAt });
  }

  private async syncPositionWithoutEntry({ wallet, client, result }: SyncPass, { position, cycle }: { position: FuturesPosition; cycle: number }): Promise<void> {
    const { symbol } = position;
    const walletId = wallet.id;
    if (isAutomaticEntryInProgress({ walletId, symbol })) return;
    if (await this.pendingEntryWaits.explains({ walletId, cycle, client, symbol, side: sideOfPosition(position) })) return;
    if (await takeIntendedEntry({ wallet, client, position })) return;

    result.changes.unknownPositions.push(symbol);
    result.detailedUnknown?.push({
      walletId,
      symbol,
      positionAmt: parseFloat(position.positionAmt),
      entryPrice: parseFloat(position.entryPrice),
      unrealizedPnl: parseFloat(position.unrealizedPnl || '0'),
      leverage: position.leverage || 1,
      marginType: position.marginType,
    });
    await adoptUnknownPosition({ wallet, client, position });
  }
}

export const positionSyncService = new PositionSyncService();
