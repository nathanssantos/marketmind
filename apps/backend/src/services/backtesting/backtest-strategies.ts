import type { BacktestConfig } from '@marketmind/types';
import { PineStrategyLoader } from '../pine/PineStrategyLoader';
import { createStrategyLibrary } from '../pine/strategy-library';
import type { PineStrategy } from '../pine/types';

export const loadBacktestStrategies = ({ pineStrategiesDir }: Pick<BacktestConfig, 'pineStrategiesDir'>): Promise<PineStrategy[]> =>
  (pineStrategiesDir ? new PineStrategyLoader([pineStrategiesDir]) : createStrategyLibrary()).loadAll();
