import type { USDMClient } from 'binance';
import { db } from '../../db';
import type { NewTradeExecution, TradeExecution, Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { resolveOrphanedExecutionExit, type OrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { closingColumnsOfOrphan } from '../executions/orphaned-exit-columns';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { mayStillBeHeld } from '../user-stream/symbol-held';
import { emitPositionClosedEvents } from '../wallets/wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallets/wallet-snapshot';
import { closeEntryAsRead, isSideStillFlat } from './entry-on-the-exchange';
import type { SyncResult } from './position-sync-helpers';

interface EntryOfWallet {
  wallet: Wallet;
  client: USDMClient;
  entry: TradeExecution;
}

const exitReasonOf = ({ exitPrice }: OrphanedExecutionExit): string => (exitPrice > 0 ? 'ORPHANED_POSITION' : 'SYNC_INCOMPLETE');

export const closingColumnsOf = (exit: OrphanedExecutionExit): Partial<NewTradeExecution> =>
  closingColumnsOfOrphan(exit, { exitSource: 'SYNC', exitReason: exitReasonOf(exit) });

const cancelRestingAddsOfTheApp = async ({ wallet, client, entry: { id, symbol } }: EntryOfWallet): Promise<void> => {
  const walletId = wallet.id;
  try {
    if (await mayStillBeHeld({ apiClient: client, walletId, symbol })) {
      logger.info({ walletId, symbol, executionId: id }, '[PositionSync] The symbol may be held again after a close — its resting orders were left in place');
      return;
    }

    const { cancelPendingEntryOrders } = await import('../user-stream/cancel-pending-entries');
    const { cancelRestingOrdersOfTheApp } = await import('../user-stream/position-lifecycle');
    await cancelPendingEntryOrders(
      { connections: new Map([[walletId, { apiClient: client }]]), getCachedWallet: () => Promise.resolve(wallet) },
      walletId,
      symbol,
      id,
    );
    await cancelRestingOrdersOfTheApp(client, walletId, symbol);
  } catch (error) {
    logger.warn({ walletId, symbol, executionId: id, error: serializeError(error) }, '[PositionSync] Resting orders of a closed position not cancelled');
  }
};

export const announceClosedEntry = async ({ wallet, client, entry, exit, result }: EntryOfWallet & {
  exit: OrphanedExecutionExit;
  result: SyncResult;
}): Promise<void> => {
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
};

const readExit = async ({ wallet, client, entry }: EntryOfWallet): Promise<OrphanedExecutionExit> => {
  const { symbol, id: executionId, entryOrderId, exitOrderId } = entry;
  try {
    const exit = await resolveOrphanedExecutionExit(client, entry);
    if (exit.exitPrice <= 0) {
      logger.warn(
        { walletId: wallet.id, symbol, executionId, entryOrderId, exitOrderId },
        '[PositionSync] Could not derive exit price from Binance trades — leaving exec SYNC_INCOMPLETE (run reconcile script to backfill)',
      );
    }
    return exit;
  } catch (error) {
    logger.warn(
      { walletId: wallet.id, symbol, error: serializeError(error) },
      '[PositionSync] Failed to fetch mark price for orphaned position PnL calculation'
    );
    return { exitPrice: 0, pnl: 0, pnlPercent: 0, totalFees: 0, entryFee: parseFloat(entry.entryFee ?? '0'), entryFeeAsset: entry.commissionAsset, exitFee: 0 };
  }
};

export const closeEntryGoneFromExchange = async ({ readStartedAt, result, ...request }: EntryOfWallet & {
  readStartedAt: number;
  result: SyncResult;
}): Promise<void> => {
  const { wallet, client, entry } = request;
  const logContext = { walletId: wallet.id, executionId: entry.id, symbol: entry.symbol };
  if (entry.openedAt.getTime() >= readStartedAt) {
    logger.info(logContext, '[PositionSync] Entry opened while the exchange was being read — left to the next pass');
    return;
  }

  const exit = await readExit(request);
  if (!(await isSideStillFlat(client, entry))) {
    logger.info(logContext, '[PositionSync] Position not confirmed as gone — entry and its protection left as they are');
    return;
  }

  const closedEntry = await closeEntryAsRead(entry, closingColumnsOf(exit));
  if (!closedEntry) {
    logger.info(logContext, '[PositionSync] Orphaned execution was closed or changed by another path meanwhile — left as it is');
    return;
  }

  await cancelStoredProtectionOrders(client, closedEntry);
  await announceClosedEntry({ wallet, client, entry: closedEntry, exit, result });
  await cancelRestingAddsOfTheApp({ wallet, client, entry: closedEntry });
};
