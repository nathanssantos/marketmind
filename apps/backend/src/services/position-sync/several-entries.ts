import type { TradeExecution, Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { getWebSocketService } from '../websocket';
import { refreshLeverageAndLiquidation, scheduleResizeAfterSizeChange } from './entry-correction';
import { announceClosedEntry, closingColumnsOf } from './entry-gone-from-exchange';
import type { SyncResult } from './position-sync-helpers';
import { planEntriesCorrection, writeEntriesCorrection, type OpenEntriesOnSide, type ResizedEntry } from './position-sync-open-entries';

const announceResizedEntry = async ({ resized, resizedRow, result }: {
  resized: ResizedEntry;
  resizedRow: TradeExecution;
  result: SyncResult;
}): Promise<void> => {
  const { entry, quantity, quantityWithoutResult } = resized;
  const { walletId, symbol, side } = entry;
  const oldQuantity = parseFloat(entry.quantity);
  result.changes.updatedPositions.push(entry.id);
  result.detailedUpdated?.push({ walletId, executionId: entry.id, symbol, field: 'Quantity', oldValue: oldQuantity, newValue: quantity });
  if (quantityWithoutResult > 0) {
    logger.warn(
      { walletId, symbol, side, executionId: entry.id, quantityWithoutResult },
      '[PositionSync] Part of an entry was closed on the exchange — quantity reduced, no profit or loss booked for that part',
    );
  }

  getWebSocketService()?.emitPositionUpdate(walletId, resizedRow);
  await scheduleResizeAfterSizeChange(resizedRow, oldQuantity);
};

export const syncSeveralOpenEntries = async ({ wallet, result, ...onSide }: OpenEntriesOnSide & { wallet: Wallet; result: SyncResult }): Promise<void> => {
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
      await announceClosedEntry({ wallet, client, entry, exit, result });
    }
    if (correction.resized && resizedRow) await announceResizedEntry({ resized: correction.resized, resizedRow, result });

    const usedUpIds = new Set(closed.map(({ entry }) => entry.id));
    remaining = entries.filter(({ id }) => !usedUpIds.has(id)).map((entry) => (entry.id === resizedRow?.id ? resizedRow : entry));
  }

  for (const entry of remaining) await refreshLeverageAndLiquidation({ entry, position, result });
};
