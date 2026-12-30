import { STRATEGY_SIGNAL_DEFINITIONS, STRATEGY_SIGNAL_INTERVAL } from '@marketmind/trading-core';
import { STRATEGY_DIRS } from '../../utils/runtime-dirs';
import { PineStrategyLoader } from '../pine/PineStrategyLoader';
import type { PineStrategy } from '../pine/types';

export interface StrategyCatalogEntry {
  id: string;
  name: string | null;
  testedTimeframes: string[];
  hasArmingPrice: boolean;
}

const loader = new PineStrategyLoader(STRATEGY_DIRS);

export const listPineSignalStrategies = (): Promise<PineStrategy[]> => loader.loadAllCached();

export const isNativeStrategy = (strategyId: string): boolean =>
  STRATEGY_SIGNAL_DEFINITIONS.some(({ id }) => id === strategyId);

export const listSignalCatalog = async (): Promise<StrategyCatalogEntry[]> => {
  const nativeEntries = STRATEGY_SIGNAL_DEFINITIONS.map(({ id }) => ({
    id,
    name: null,
    testedTimeframes: [STRATEGY_SIGNAL_INTERVAL],
    hasArmingPrice: true,
  }));
  const pineEntries = (await listPineSignalStrategies()).map(({ metadata }) => ({
    id: metadata.id,
    name: metadata.name,
    testedTimeframes: metadata.testedTimeframes,
    hasArmingPrice: false,
  }));
  return [...nativeEntries, ...pineEntries.sort((a, b) => a.name.localeCompare(b.name))];
};
