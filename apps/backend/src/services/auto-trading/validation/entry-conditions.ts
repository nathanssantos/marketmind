import type { Kline, PositionSide } from '@marketmind/types';
import type { EntryFilterCheck } from '../../filters';
import { parseConfluenceConditions } from '../../../utils/profile-transformers';
import { evaluateConfluence, type EvaluateConfluenceConditionResult } from '../../confluence/evaluate-confluence';
import { tradingProfileQueries } from '../../database/tradingProfileQueries';
import { serializeError } from '../../../utils/errors';
import type { ActiveWatcher } from '../types';

const ENTRY_CONDITIONS = {
  id: 'entryConditions',
  displayName: 'Entry Conditions',
  statsKey: 'skippedEntryConditions',
} as const;

interface EntryConditionsRequest {
  watcher: ActiveWatcher;
  direction: PositionSide;
  klines: Kline[];
  getKlines: (interval: string) => Promise<Kline[]>;
}

const nameOf = ({ indicatorLabel, conditionId, resolvedTimeframe, op }: EvaluateConfluenceConditionResult): string =>
  `${indicatorLabel || conditionId} ${op} on ${resolvedTimeframe}`;

const hasNoData = ({ evaluated, value }: EvaluateConfluenceConditionResult): boolean => !evaluated || value === null;

const verdictOf = (required: EvaluateConfluenceConditionResult[]): Pick<EntryFilterCheck, 'status' | 'reason' | 'shownValue'> => {
  const failed = required.filter(({ passed }) => !passed);
  const shownValue = `${required.length - failed.length}/${required.length}`;
  if (failed.length === 0) return { status: 'passed', reason: 'every required condition passed', shownValue };

  const withoutData = failed.filter(hasNoData);
  if (withoutData.length === 0) return { status: 'blocked', reason: `not met: ${failed.map(nameOf).join(', ')}`, shownValue };
  const missing = withoutData.map((result) => `${nameOf(result)} (${result.error ?? 'too few candles'})`).join(', ');
  return { status: 'blocked', reason: `No data: ${missing}`, shownValue };
};

export const checkEntryConditions = async ({ watcher, direction, klines, getKlines }: EntryConditionsRequest): Promise<EntryFilterCheck | null> => {
  const { profileId, userId, symbol, interval, marketType } = watcher;
  if (!profileId) return null;

  try {
    const profile = await tradingProfileQueries.findByIdAndUser(profileId, userId);
    const required = parseConfluenceConditions(profile?.confluenceConditions).filter(
      ({ enabled, tier, side }) => enabled && tier === 'required' && (side === direction || side === 'BOTH'),
    );
    if (required.length === 0) return null;

    const signal = klines[klines.length - 1];
    if (!signal) return { ...ENTRY_CONDITIONS, status: 'blocked', reason: 'No data: no closed candle to judge the entry conditions with' };

    const { results } = await evaluateConfluence({
      userId, symbol, interval, marketType, conditions: required, side: direction, referenceTime: signal.closeTime, getKlines,
    });
    return { ...ENTRY_CONDITIONS, ...verdictOf(results) };
  } catch (error) {
    return { ...ENTRY_CONDITIONS, status: 'blocked', reason: `No data: the entry conditions could not be read (${serializeError(error)})` };
  }
};
