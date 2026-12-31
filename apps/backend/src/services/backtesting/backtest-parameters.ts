import type { BacktestConfig } from '@marketmind/types';
import type { ParameterCombination } from './parameter-grid';

export const ENGINE_PARAMETERS: readonly string[] = [
  'stopLossPercent',
  'takeProfitPercent',
  'minConfidence',
  'positionSizePercent',
  'commission',
  'maxConcurrentPositions',
  'maxTotalExposure',
];

const GIVEN_AS_PERCENT: readonly string[] = ['commission', 'maxTotalExposure'];

export const withParameters = (baseConfig: BacktestConfig, parameters: ParameterCombination): BacktestConfig => {
  const entries = Object.entries(parameters);
  const engineParameters = entries
    .filter(([name]) => ENGINE_PARAMETERS.includes(name))
    .map(([name, value]): [string, number] => [name, GIVEN_AS_PERCENT.includes(name) ? value / 100 : value]);
  const strategyParameters = entries.filter(([name]) => !ENGINE_PARAMETERS.includes(name));
  if (strategyParameters.length === 0) return { ...baseConfig, ...Object.fromEntries(engineParameters) };
  return {
    ...baseConfig,
    ...Object.fromEntries(engineParameters),
    strategyParams: { ...baseConfig.strategyParams, ...Object.fromEntries(strategyParameters) },
  };
};
