import type { TradeExecution, Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';

const REASON_LEFT_ALONE = {
  autoCloseOnExchangeWallet: 'Stale trade left open: auto close does not act on a wallet that trades on an exchange',
  noExchangeStopToTighten: 'Stop not tightened: the position has no stop order on the exchange to move',
  spotExchangeWallet: 'Stop not tightened: stop tightening does not act on a spot wallet that trades on an exchange',
} as const;

type ReasonLeftAlone = keyof typeof REASON_LEFT_ALONE;

export class TradesLeftAloneLog {
  private readonly reasonsLeftAloneReported = new Set<string>();

  warnOnce(reason: ReasonLeftAlone, execution: TradeExecution, wallet: Wallet): void {
    const reported = `${reason}:${execution.id}`;
    if (this.reasonsLeftAloneReported.has(reported)) return;
    this.reasonsLeftAloneReported.add(reported);

    logger.warn({
      executionId: execution.id,
      walletId: execution.walletId,
      walletType: wallet.walletType,
      symbol: execution.symbol,
      barsInTrade: execution.barsInTrade ?? 0,
    }, REASON_LEFT_ALONE[reason]);
  }
}
