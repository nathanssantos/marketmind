import type { Interval, Kline, TradingSetup } from '@marketmind/types';
import { evaluateEntryFilters, type EntryFilterCheck } from '../../../utils/filters';
import type { PineStrategy } from '../../pine/types';
import type { WatcherLogBuffer } from '../../watcher-batch-logger';
import type { ActiveWatcher, FilterValidatorConfig, FilterValidatorDeps, FilterValidationResult } from '../types';
import { checkEntryConditions } from './entry-conditions';

export type { FilterValidatorConfig, FilterValidatorDeps, FilterValidationResult };

const logCheck = (logBuffer: WatcherLogBuffer, { displayName, status, reason, shownValue, details }: EntryFilterCheck): void => {
  const passed = status !== 'blocked';
  logBuffer.addFilterCheck({ filterName: displayName, passed, reason, details });
  logBuffer.addValidationCheck({ name: displayName, passed, value: shownValue, reason });
};

const detailsOf = ({ reason, details }: EntryFilterCheck): Record<string, unknown> => ({ reason, ...details });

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
    const getHigherKlines = (higherInterval: Interval): Promise<Kline[]> =>
      this.deps.getHtfKlines({ symbol, interval: higherInterval, marketType, exchange });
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
        getHigherKlines,
        getFundingRate: () => this.deps.getCachedFundingRate(symbol),
      },
    });

    for (const check of checks) logCheck(logBuffer, check);
    if (!passed) return { passed, filterResults, rejectionReason, rejectionDetails: rejection && detailsOf(rejection) };

    const entryConditions = await checkEntryConditions({
      watcher,
      direction: setup.direction,
      klines: cycleKlines,
      getKlines: (timeframe) => (timeframe === interval ? Promise.resolve(cycleKlines) : getHigherKlines(timeframe as Interval)),
    });
    if (!entryConditions) return { passed, filterResults };

    logCheck(logBuffer, entryConditions);
    if (entryConditions.status !== 'blocked') return { passed, filterResults };
    return {
      passed: false,
      filterResults,
      rejectionReason: `${entryConditions.displayName} not met`,
      rejectionDetails: detailsOf(entryConditions),
    };
  }
}
