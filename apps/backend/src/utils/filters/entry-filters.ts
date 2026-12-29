import type { FilterResults, Kline } from '@marketmind/types';
import { MAX_INDICATOR_KLINES } from '../../services/pine/latest-indicators';
import { EXTERNAL_KLINES_NEEDED, klinesClosedBy } from './external-klines';
import {
  FILTER_REGISTRY,
  type EntryFilterContext,
  type EntryFilterSources,
  type EntryFilterVerdict,
  type FilterDef,
} from './filter-registry';

export type EntryFilterStatus = 'passed' | 'blocked' | 'notApplicable';

export interface EntryFilterCheck extends Pick<EntryFilterVerdict, 'reason' | 'shownValue' | 'details'> {
  id: string;
  displayName: string;
  statsKey: string;
  status: EntryFilterStatus;
}

export type EntryFilterInput = Omit<EntryFilterContext, 'signal' | 'results'>;

export interface EntryFilterOutcome {
  passed: boolean;
  checks: EntryFilterCheck[];
  filterResults: FilterResults;
  rejection?: EntryFilterCheck;
  rejectionReason?: string;
}

const closedAtSignal = (sources: EntryFilterSources, { closeTime }: Kline): EntryFilterSources => {
  const closedSeries = new Map<string, Promise<Kline[]>>();
  const readOnce = (key: string, read: () => Promise<Kline[]>): Promise<Kline[]> => {
    const known = closedSeries.get(key);
    if (known) return known;

    const reading = read().then((klines) => klinesClosedBy(klines, { closeTime, limit: EXTERNAL_KLINES_NEEDED }));
    closedSeries.set(key, reading);
    return reading;
  };

  return {
    ...sources,
    getBtcKlines: () => readOnce('btc', sources.getBtcKlines),
    getHigherKlines: (interval) => readOnce(interval, () => sources.getHigherKlines(interval)),
  };
};

const runFilter = async (filter: FilterDef, context: EntryFilterContext): Promise<EntryFilterCheck> => {
  const { id, displayName, statsKey } = filter;
  const notApplicable = filter.notApplicableReason?.(context) ?? null;
  if (notApplicable !== null) {
    return { id, displayName, statsKey, status: 'notApplicable', reason: `not applied: ${notApplicable}` };
  }

  const { isAllowed, reason, shownValue, details, results } = await filter.run(context);
  Object.assign(context.results, results);
  return { id, displayName, statsKey, status: isAllowed ? 'passed' : 'blocked', reason, shownValue, details };
};

export const evaluateEntryFilters = async (input: EntryFilterInput): Promise<EntryFilterOutcome> => {
  const checks: EntryFilterCheck[] = [];
  const filterResults: FilterResults = {};
  const enabledFilters = FILTER_REGISTRY.filter(({ enableKey, isTurnedOn }) => isTurnedOn?.(input.config) ?? input.config[enableKey]);
  const signal: Kline | undefined = input.klines[input.klines.length - 1];
  if (enabledFilters.length === 0) return { passed: true, checks, filterResults };
  if (!signal) return { passed: false, checks, filterResults, rejectionReason: 'No data: no closed candle to filter the entry with' };

  const context: EntryFilterContext = {
    ...input,
    klines: input.klines.slice(-MAX_INDICATOR_KLINES),
    signal,
    sources: closedAtSignal(input.sources, signal),
    results: filterResults,
  };

  for (const filter of enabledFilters) {
    const check = await runFilter(filter, context);
    checks.push(check);
    if (check.status !== 'blocked') continue;
    return { passed: false, checks, filterResults, rejection: check, rejectionReason: `${check.displayName} filter failed` };
  }

  return { passed: true, checks, filterResults };
};
