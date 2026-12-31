import { ENGINE_PARAMETERS } from '../../services/backtesting/backtest-parameters';
import { loadBacktestStrategies } from '../../services/backtesting/backtest-strategies';
import { ValidationError } from './validators';

const asList = (names: string[]): string => names.map((name) => `    - ${name}`).join('\n');

export const validateStrategy = async (strategy: string, parameterNames: string[] = []): Promise<void> => {
  const strategies = await loadBacktestStrategies({});
  const chosen = strategies.find(({ metadata }) => metadata.id === strategy);
  if (!chosen) {
    const names = strategies.map(({ metadata }) => metadata.id).sort((a, b) => a.localeCompare(b));
    throw new ValidationError(`Invalid strategy "${strategy}". Valid strategies:\n${asList(names)}`);
  }

  const known = [...ENGINE_PARAMETERS, ...Object.keys(chosen.metadata.parameters)];
  const unknown = parameterNames.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new ValidationError(`Unknown parameter "${unknown.join('", "')}" for ${strategy}. Valid parameters:\n${asList(known)}`);
  }
};
