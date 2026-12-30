import type { EntryFillFeeReport } from './complete-opened-entry';
import { announceEndOfOrder, readPendingEntryOfOrder, storeEndOfOrder } from './ended-order';
import { handleEntryPart, waitForPartsUnderWay } from './handle-entry-part';
import { handlePendingFill } from './handle-pending-fill';

export interface EndedEntryOrder extends Omit<EntryFillFeeReport, 'filledAt'> {
  status: string;
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
}

const openWhatWasExecuted = async (order: EndedEntryOrder, pendingExecutionId: string): Promise<void> => {
  const { orderQuantity, executedQuantity, averagePrice } = order;
  if (executedQuantity === 0) return;
  if (executedQuantity < orderQuantity) {
    await handleEntryPart({ ...order, filledAt: Date.now(), pendingExecutionId, lastFilledPrice: averagePrice, mayBeCountedAlready: true });
    return;
  }
  await handlePendingFill({
    ...order,
    filledAt: Date.now(),
    pendingExecutionId,
    fillPrice: averagePrice,
    quantityToMerge: executedQuantity,
    quantityToProtect: executedQuantity,
    mayBeCountedAlready: true,
  });
};

export const hasPendingEntry = async (walletId: string, orderId: string): Promise<boolean> =>
  !!(await readPendingEntryOfOrder({ walletId, orderId }));

export const handleEndedEntryOrder = async (order: EndedEntryOrder): Promise<void> => {
  const pending = await readPendingEntryOfOrder(order);
  if (pending) await openWhatWasExecuted(order, pending.id);
  if (order.executedQuantity >= order.orderQuantity) return;

  if (pending) await waitForPartsUnderWay(pending.id);
  const store = () => storeEndOfOrder(order);
  const { cancelledEntries } = await (pending ? order.ctx.withPyramidLock(order.walletId, order.symbol, store) : store());
  announceEndOfOrder(order, cancelledEntries);
};
