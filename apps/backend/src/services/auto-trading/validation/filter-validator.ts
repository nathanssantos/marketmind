import type { Kline, TradingSetup } from '@marketmind/types';
import { evaluateEntryFilters, type EntryFilterCheck } from '../../../utils/filters';
import type { PineStrategy } from '../../pine/types';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';
import type { ActiveWatcher, FilterValidatorConfig, FilterValidatorDeps, FilterValidationResult } from '../types';

export type { FilterValidatorConfig, FilterValidatorDeps, FilterValidationResult };

const logCheck = (logBuffer: WatcherLogBuffer, { displayName, status, reason, shownValue, details }: EntryFilterCheck): void => {
  const passed = status !== 'blocked';
  logBuffer.addFilterCheck({ filterName: displayName, passed, reason, details });
  logBuffer.addValidationCheck({ name: displayName, passed, value: shownValue, reason });
};

export class FilterValidator {
  constructor(private deps: FilterValidatorDeps) {}

  async validateFilters(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    config: FilterValidatorConfig,
    cycleKlines: Kline[],
    _strategies: PineStrategy[],
    logBuffer: WatcherLogBuffer
  ): Promise<FilterValidationResult> {
    const { symbol, interval, marketType, exchange } = watcher;
    const { passed, checks, filterResults, rejection, rejectionReason } = await evaluateEntryFilters({
      config,
      klines: cycleKlines,
      direction: setup.direction,
      setupType: setup.type,
      symbol,
      interval,
      marketType,
      exchange,
      sources: {
        getBtcKlines: () => this.deps.getBtcKlines(interval, marketType),
        getHigherKlines: (higherInterval) => this.deps.getHtfKlines({ symbol, interval: higherInterval, marketType, exchange }),
        getFundingRate: () => this.deps.getCachedFundingRate(symbol),
      },
    });

    for (const check of checks) logCheck(logBuffer, check);
    if (passed) return { passed, filterResults };

    return {
      passed,
      filterResults,
      rejectionReason,
      rejectionDetails: rejection && { reason: rejection.reason, ...rejection.details },
    };
  }
}
