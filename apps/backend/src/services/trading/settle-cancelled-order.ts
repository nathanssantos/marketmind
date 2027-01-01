import type { Wallet } from '../../db/schema';
import { settleCancelledLiveEntry } from './cancelled-live-entry';
import { cancelPendingEntriesOf, markOrderCancelled } from './cancelled-order-records';

export interface CancelledOrder {
  wallet: Wallet;
  symbol: string;
  orderId: string;
  isConditional: boolean;
}

export const settleCancelledOrder = async ({ wallet, symbol, orderId, isConditional }: CancelledOrder): Promise<void> => {
  const walletId = wallet.id;
  const settlement = isConditional ? 'NO_PENDING_ENTRY' : await settleCancelledLiveEntry({ wallet, symbol, orderId });
  if (settlement !== 'NO_PENDING_ENTRY') return;

  await markOrderCancelled({ walletId, orderId });
  await cancelPendingEntriesOf({ walletId, orderId });
};
