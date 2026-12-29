import { STRATEGY_SIGNAL_DEFINITIONS, STRATEGY_SIGNAL_INTERVAL } from '@marketmind/trading-core';
import { STRATEGY_DIRS } from '../../utils/runtime-dirs';
import { PineStrategyLoader } from '../pine/PineStrategyLoader';
import type { PineStrategy } from '../pine/types';
import { SIGNAL_INTERVALS, type SignalInterval } from './constants';

export interface StrategyCatalogEntry {
  id: string;
  name: string | null;
  timeframes: string[];
  hasArmingPrice: boolean;
}

const loader = new PineStrategyLoader(STRATEGY_DIRS);

const isSignalInterval = (timeframe: string): timeframe is SignalInterval =>
  SIGNAL_INTERVALS.some((interval) => interval === timeframe);

export const listPineSignalStrategies = async (): Promise<PineStrategy[]> =>
  (await loader.loadAllCached()).filter(({ metadata }) => metadata.timeframes.some(isSignalInterval));

export const isNativeStrategy = (strategyId: string): boolean =>
  STRATEGY_SIGNAL_DEFINITIONS.some(({ id }) => id === strategyId);

export const listSignalCatalog = async (): Promise<StrategyCatalogEntry[]> => {
  const nativeEntries = STRATEGY_SIGNAL_DEFINITIONS.map(({ id }) => ({
    id,
    name: null,
    timeframes: [STRATEGY_SIGNAL_INTERVAL],
    hasArmingPrice: true,
  }));
  const pineEntries = (await listPineSignalStrategies()).map(({ metadata }) => ({
    id: metadata.id,
    name: metadata.name,
    timeframes: metadata.timeframes,
    hasArmingPrice: false,
  }));
  return [...nativeEntries, ...pineEntries.sort((a, b) => a.name.localeCompare(b.name))];
};
