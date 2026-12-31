import type { Kline } from '@marketmind/types';
import { TIME_MS } from '@marketmind/types';

export type HalvingPhase = 'accumulation' | 'markup' | 'distribution' | 'markdown';

export interface HalvingCycleResult {
  phase: (HalvingPhase | null)[];
  daysFromHalving: (number | null)[];
  cycleProgress: (number | null)[];
}

const BITCOIN_HALVINGS_NEWEST_FIRST = ['2028-04-20', '2024-04-20', '2020-05-11', '2016-07-09', '2012-11-28'].map((date) => Date.parse(date));

const CYCLE_DAYS = 1460;
const PHASES_IN_ORDER = ['accumulation', 'markup', 'distribution', 'markdown'] as const;

const daysSinceLastHalving = (timestamp: number): number | null => {
  const lastHalving = BITCOIN_HALVINGS_NEWEST_FIRST.find((halving) => timestamp >= halving);
  return lastHalving === undefined ? null : Math.floor((timestamp - lastHalving) / TIME_MS.DAY);
};

const progressOf = (days: number): number => (days % CYCLE_DAYS) / CYCLE_DAYS;

const phaseOf = (progress: number): HalvingPhase => PHASES_IN_ORDER[Math.floor(progress * PHASES_IN_ORDER.length)] ?? 'markdown';

export const calculateHalvingCycle = (klines: Kline[]): HalvingCycleResult => {
  const daysFromHalving = klines.map((kline) => daysSinceLastHalving(kline.openTime));
  const cycleProgress = daysFromHalving.map((days) => (days === null ? null : progressOf(days)));

  return {
    phase: cycleProgress.map((progress) => (progress === null ? null : phaseOf(progress))),
    daysFromHalving,
    cycleProgress,
  };
};
