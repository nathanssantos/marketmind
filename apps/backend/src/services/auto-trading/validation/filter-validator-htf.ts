import type { TradingSetup } from '@marketmind/types';
import {
  checkStochasticHtfCondition,
  checkStochasticRecoveryHtfCondition,
  getOneStepAboveTimeframe,
} from '../../../utils/filters';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';
import type { ActiveWatcher, FilterValidatorDeps } from '../types';

interface HtfCheckDeps {
  getHtfKlines: FilterValidatorDeps['getHtfKlines'];
}

export const checkStochasticHtfFilter = async (
  deps: HtfCheckDeps,
  watcher: Pick<ActiveWatcher, 'symbol' | 'interval' | 'marketType' | 'exchange'>,
  setup: TradingSetup,
  logBuffer: WatcherLogBuffer
): Promise<{ passed: boolean }> => {
  const htfInterval = getOneStepAboveTimeframe(watcher.interval);
  if (!htfInterval) return { passed: true };

  const htfKlines = await deps.getHtfKlines({
    symbol: watcher.symbol,
    interval: htfInterval,
    marketType: watcher.marketType,
    exchange: watcher.exchange,
  });
  if (htfKlines.length === 0) return { passed: true };

  const result = await checkStochasticHtfCondition(htfKlines, setup.openTime, setup.direction);

  logBuffer.addFilterCheck({
    filterName: 'HTF Stochastic',
    passed: result.isAllowed,
    reason: result.reason ?? 'N/A',
    details: { k: result.currentK?.toFixed(1) ?? 'N/A', htfInterval },
  });

  if (!result.isAllowed) return { passed: false };
  return { passed: true };
};

export const checkStochasticRecoveryHtfFilter = async (
  deps: HtfCheckDeps,
  watcher: Pick<ActiveWatcher, 'symbol' | 'interval' | 'marketType' | 'exchange'>,
  setup: TradingSetup,
  logBuffer: WatcherLogBuffer
): Promise<{ passed: boolean }> => {
  const htfInterval = getOneStepAboveTimeframe(watcher.interval);
  if (!htfInterval) return { passed: true };

  const htfKlines = await deps.getHtfKlines({
    symbol: watcher.symbol,
    interval: htfInterval,
    marketType: watcher.marketType,
    exchange: watcher.exchange,
  });
  if (htfKlines.length === 0) return { passed: true };

  const result = await checkStochasticRecoveryHtfCondition(htfKlines, setup.openTime, setup.direction);

  logBuffer.addFilterCheck({
    filterName: 'HTF Stochastic Recovery',
    passed: result.isAllowed,
    reason: result.reason ?? 'N/A',
    details: { k: result.currentK?.toFixed(1) ?? 'N/A', htfInterval },
  });

  if (!result.isAllowed) return { passed: false };
  return { passed: true };
};
