import type { ParameterRange } from '../../services/backtesting/parameter-grid';
import { ValidationError } from './validators';

export const parameterNameOf = (param: string): string => param.split('=')[0] ?? '';

export const parseParameterRange = (param: string, { minValues, analysis }: { minValues: number; analysis: string }): ParameterRange => {
  const [name, list] = param.split('=');
  if (!name || !list) throw new ValidationError(`Invalid parameter format: ${param}. Expected format: name=val1,val2,val3`);

  const values = [...new Set(list.split(',').map(Number))].sort((a, b) => a - b);
  const [min, second] = values;
  const max = values.at(-1);
  if (min === undefined || second === undefined || max === undefined || values.length < minValues || values.some(Number.isNaN)) {
    throw new ValidationError(`Parameter ${name} must have at least ${minValues} different numbers for ${analysis}`);
  }
  return { name, min, max, step: second - min };
};

export const describeRanges = (ranges: ParameterRange[]): string =>
  ranges.map(({ name, min, step, max }) => `${name}=[${min}:${step}:${max}]`).join(' ');
