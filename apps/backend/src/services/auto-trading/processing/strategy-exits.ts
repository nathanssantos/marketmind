import type { Kline, TimeInterval } from '@marketmind/types';
import { and, eq, isNotNull } from 'drizzle-orm';
import { db } from '../../../db';
import { tradeExecutions } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { strategyExitReason } from '../../pine/strategy-exit';
import type { StrategyPlots } from '../../pine/strategy-plots';
import type { PineStrategy } from '../../pine/types';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';
import type { ActiveWatcher } from '../types';

export const closeTradesTheirStrategyLeft = async ({ watcher, lastCandle, strategies, evaluateLastCandle, logBuffer }: {
  watcher: ActiveWatcher;
  lastCandle: Kline;
  strategies: PineStrategy[];
  evaluateLastCandle: (strategy: PineStrategy) => Promise<StrategyPlots>;
  logBuffer: WatcherLogBuffer;
}): Promise<{ failed: number }> => {
  const openTrades = await db.select().from(tradeExecutions).where(and(
    eq(tradeExecutions.walletId, watcher.walletId),
    eq(tradeExecutions.symbol, watcher.symbol),
    eq(tradeExecutions.marketType, watcher.marketType),
    eq(tradeExecutions.entryInterval, watcher.interval),
    eq(tradeExecutions.status, 'open'),
    isNotNull(tradeExecutions.setupType),
  ));

  let failed = 0;
  for (const trade of openTrades) {
    if (!trade.setupType) continue;
    try {
      const strategy = strategies.find(({ metadata }) => metadata.id === trade.setupType);
      const reason = strategyExitReason({
        trade: { strategyId: trade.setupType, direction: trade.side, openedAt: trade.openedAt.getTime() },
        exitSignal: strategy ? (await evaluateLastCandle(strategy)).exitSignal : null,
        lastClosedOpenTime: lastCandle.openTime,
        interval: watcher.interval as TimeInterval,
      });
      if (!reason) continue;

      const { executeExit } = await import('../../position-monitor/exit-execution');
      await executeExit(trade, parseFloat(lastCandle.close), reason);
      logBuffer.log('✓', 'Trade closed by its strategy', { setupType: trade.setupType, direction: trade.side, reason });
    } catch (error) {
      failed++;
      logBuffer.error('✗', 'Could not close a trade its strategy left', { setupType: trade.setupType, error: serializeError(error) });
    }
  }
  return { failed };
};
