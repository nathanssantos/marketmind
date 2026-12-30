import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  SetupVolumeType,
  SetupStrategyType,
  SetupMomentumType,
} from '@marketmind/types';
import { logger } from '../../services/logger';
import { CODED_STRATEGIES } from '../../services/pine/coded-strategies';
import { parseMetadata, PINE_EXTENSION } from '../../services/pine/PineStrategyLoader';
import type { PineStrategyMetadata } from '../../services/pine/types';
import { STRATEGY_DIRS } from '../runtime-dirs';

interface StrategyFilterTypes {
  volumeType: SetupVolumeType;
  strategyType: SetupStrategyType;
  momentumType: SetupMomentumType;
}

const DEFAULT_FILTER_TYPES: StrategyFilterTypes = {
  volumeType: 'ANY',
  strategyType: 'ANY',
  momentumType: 'ANY',
};

const FALLBACK_FILTER_TYPES: Record<string, StrategyFilterTypes> = {
  'breakout-long': { volumeType: 'BREAKOUT', strategyType: 'TREND_FOLLOWING', momentumType: 'BREAKOUT' },
  'breakout-short': { volumeType: 'BREAKOUT', strategyType: 'TREND_FOLLOWING', momentumType: 'BREAKOUT' },
  'trend-continuation': { volumeType: 'PULLBACK', strategyType: 'TREND_FOLLOWING', momentumType: 'PULLBACK' },
  'oversold-bounce': { volumeType: 'REVERSAL', strategyType: 'MEAN_REVERSION', momentumType: 'REVERSAL' },
  'overbought-fade': { volumeType: 'REVERSAL', strategyType: 'MEAN_REVERSION', momentumType: 'REVERSAL' },
  'support-bounce': { volumeType: 'REVERSAL', strategyType: 'MEAN_REVERSION', momentumType: 'REVERSAL' },
  'resistance-fade': { volumeType: 'REVERSAL', strategyType: 'MEAN_REVERSION', momentumType: 'REVERSAL' },
  'ema9-pullback': { volumeType: 'PULLBACK', strategyType: 'TREND_FOLLOWING', momentumType: 'PULLBACK' },
  'ema9-double-pullback': { volumeType: 'PULLBACK', strategyType: 'TREND_FOLLOWING', momentumType: 'PULLBACK' },
  'ema9-continuation': { volumeType: 'PULLBACK', strategyType: 'TREND_FOLLOWING', momentumType: 'PULLBACK' },
};

const filterTypesOf = ({ filters }: PineStrategyMetadata): StrategyFilterTypes => ({
  volumeType: (filters.volumeType ?? DEFAULT_FILTER_TYPES.volumeType) as SetupVolumeType,
  strategyType: (filters.strategyType ?? DEFAULT_FILTER_TYPES.strategyType) as SetupStrategyType,
  momentumType: (filters.momentumType ?? DEFAULT_FILTER_TYPES.momentumType) as SetupMomentumType,
});

const readStrategyMetadata = (filePath: string): PineStrategyMetadata[] => {
  try {
    return [parseMetadata(readFileSync(filePath, 'utf-8'), filePath)];
  } catch (error) {
    logger.warn({ filePath, error }, 'Failed to read the filter types of a strategy');
    return [];
  }
};

const loadFilterTypes = (): Map<string, StrategyFilterTypes> => {
  const strategiesOnDisk = STRATEGY_DIRS.filter((directory) => existsSync(directory)).flatMap((directory) =>
    readdirSync(directory)
      .filter((file) => file.endsWith(PINE_EXTENSION))
      .flatMap((file) => readStrategyMetadata(join(directory, file))),
  );
  return new Map([
    ...Object.entries(FALLBACK_FILTER_TYPES),
    ...[...CODED_STRATEGIES.map(({ metadata }) => metadata), ...strategiesOnDisk]
      .map((metadata): [string, StrategyFilterTypes] => [metadata.id, filterTypesOf(metadata)]),
  ]);
};

let filterTypesByStrategy: Map<string, StrategyFilterTypes> | undefined;

const filterTypesOfStrategy = (strategyId: string): StrategyFilterTypes => {
  filterTypesByStrategy ??= loadFilterTypes();
  return filterTypesByStrategy.get(strategyId) ?? DEFAULT_FILTER_TYPES;
};

export const getStrategyVolumeType = (strategyId: string): SetupVolumeType => filterTypesOfStrategy(strategyId).volumeType;

export const getStrategyStrategyType = (strategyId: string): SetupStrategyType => filterTypesOfStrategy(strategyId).strategyType;

export const getStrategyMomentumType = (strategyId: string): SetupMomentumType => filterTypesOfStrategy(strategyId).momentumType;
