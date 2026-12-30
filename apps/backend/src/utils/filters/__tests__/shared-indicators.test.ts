import type { Kline, PositionSide } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, randomNumbers, randomWalk } from '../../../__tests__/helpers/candles';
import { indicatorWindow, MAX_INDICATOR_KLINES } from '../../../services/pine/latest-indicators';
import { PineIndicatorService } from '../../../services/pine/PineIndicatorService';
import { evaluateEntryFilters, type EntryFilterInput } from '../entry-filters';
import { FILTER_REGISTRY, type EntryFilterContext } from '../filter-registry';

const HISTORY = 3_200;
const DECISIONS_AT = [2_450, 2_700, 2_950, HISTORY];
const EXTERNAL_IDS = ['mtf', 'btcCorrelation', 'funding', 'confluence', 'stochasticHtf', 'stochasticRecoveryHtf'];
const OWN_FILTERS = FILTER_REGISTRY.filter(({ id }) => !EXTERNAL_IDS.includes(id));

const historyOf = (interval: '1m' | '15m', seed: number): Kline[] => {
  const random = randomNumbers(seed + 1);
  return candlesOf(randomWalk({ count: HISTORY, seed, step: 0.006 }), {
    interval, volumes: Array.from({ length: HISTORY }, () => 50 + random() * 200),
  });
};

const inputFor = (klines: Kline[], interval: string, direction: PositionSide): Omit<EntryFilterInput, 'config'> => ({
  klines, direction, interval, setupType: 'breakout-long', symbol: 'ETHUSDT', marketType: 'FUTURES', exchange: 'BINANCE',
  sources: { getBtcKlines: async () => klines, getHigherKlines: async () => klines, getFundingRate: async () => 0.01 },
});

const contextFor = (klines: Kline[], interval: string, direction: PositionSide): EntryFilterContext => ({
  ...inputFor(klines, interval, direction), config: {}, signal: klines[klines.length - 1]!, results: {},
});

describe('indicators shared by the filters of one decision', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it.each([['1m', 3], ['1m', 17], ['15m', 29]] as const)('decide on %s (seed %i) exactly as with the whole history', async (interval, seed) => {
    const history = historyOf(interval, seed);
    const directions = ['LONG', 'SHORT'] as const;

    const decided: string[] = [];
    for (const count of DECISIONS_AT) {
      for (const direction of directions) {
        for (const { id, enableKey } of OWN_FILTERS) {
          const { checks } = await evaluateEntryFilters({ ...inputFor(history.slice(0, count), interval, direction), config: { [enableKey]: true } });
          decided.push(`${count} ${direction} ${id} ${checks[0]!.status === 'passed'} ${checks[0]!.reason}`);
        }
      }
    }

    vi.spyOn(indicatorWindow, 'klinesFor').mockReturnValue(HISTORY);
    const withWholeHistory: string[] = [];
    for (const count of DECISIONS_AT) {
      const klines = history.slice(0, count);
      for (const direction of directions) {
        for (const { id, run } of OWN_FILTERS) {
          const { isAllowed, reason } = await run(contextFor(klines, interval, direction));
          withWholeHistory.push(`${count} ${direction} ${id} ${isAllowed} ${reason}`);
        }
      }
    }

    expect(decided).toEqual(withWholeHistory);
    expect(decided.filter((line) => line.includes(' true ')).length).toBeGreaterThan(0);
    expect(decided.filter((line) => line.includes(' false ')).length).toBeGreaterThan(0);
  }, 60_000);

  it('are computed once for the filters that use the same one, on no more candles than needed', async () => {
    const single = vi.spyOn(PineIndicatorService.prototype, 'compute');
    const multi = vi.spyOn(PineIndicatorService.prototype, 'computeMulti');
    const context = contextFor(historyOf('1m', 3), '1m', 'LONG');

    await Promise.all(OWN_FILTERS.map(({ run }) => run(context)));

    const calls = [...single.mock.calls, ...multi.mock.calls];
    const computed = calls.map(([type, , params]) => `${type} ${JSON.stringify(params)}`);
    expect(new Set(computed).size).toBe(computed.length);
    expect(computed).toContain('dmi {"period":14}');
    expect(Math.max(...calls.map(([, klines]) => klines.length))).toBeLessThanOrEqual(MAX_INDICATOR_KLINES);
  });

  it('read one higher series for every filter that wants it', async () => {
    const klines = historyOf('15m', 3).slice(-600);
    const getHigherKlines = vi.fn(async () => klines);

    await evaluateEntryFilters({
      ...inputFor(klines, '2h', 'LONG'),
      config: { useStochasticHtfFilter: true, useMtfFilter: true },
      sources: { ...inputFor(klines, '2h', 'LONG').sources, getHigherKlines },
    });

    expect(getHigherKlines).toHaveBeenCalledTimes(1);
  });
});
