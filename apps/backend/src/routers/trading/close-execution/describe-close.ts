import { listOpenExecutions } from '../../../services/executions/open-executions';
import type { TradesClosedFromExchangeExit } from '../../../services/position-sync/position-already-closed';
import type { CloseTotals, FuturesCloseResult } from '../../../services/trading/close-in-full';
import { refreshLiveBinanceFuturesWalletBalance } from '../../../services/wallets/wallet-snapshot';
import { summarizeCloseInParts, summarizeExits, type ClosedExecution } from './close-summaries';
import { closeGoneTrades } from './gone-position';
import type { TradesToClose } from './trades-to-close';

type ExecutionAfterTheClose = Pick<ClosedExecution, 'marketType' | 'walletId' | 'openExecutions'>;

export const readAfterTheClose = async ({ db, userId, execution: { marketType, walletId } }: Pick<TradesToClose, 'db' | 'userId' | 'execution'>): Promise<ExecutionAfterTheClose> =>
  ({ marketType, walletId, openExecutions: await listOpenExecutions(db, { walletId, userId }) });

export const describeGoneClose = async (close: TradesToClose, gone: TradesClosedFromExchangeExit): Promise<ClosedExecution> => ({
  ...summarizeExits(gone.trades),
  exitOrderId: null,
  leverage: close.leverage,
  ...await readAfterTheClose(close),
});

export const describeCloseInParts = async (close: TradesToClose, result: FuturesCloseResult, totals: CloseTotals): Promise<ClosedExecution> => {
  const { db, wallet, execution, leverage } = close;
  const { outcome, orders: [firstOrder, secondOrder] } = result;
  const gone = outcome === 'REST_ALREADY_GONE' ? await closeGoneTrades(wallet, execution) : null;
  if (!gone) await refreshLiveBinanceFuturesWalletBalance({ db }, wallet);
  return {
    ...summarizeCloseInParts(totals),
    exitOrderId: (secondOrder ?? firstOrder).orderId,
    leverage,
    ...await readAfterTheClose(close),
  };
};
