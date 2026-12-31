export type ParameterGrid = Record<string, number[]>;

export type ParameterCombination = Record<string, number>;

export interface ParameterRange {
  name: string;
  min: number;
  max: number;
  step: number;
}

const LARGE_GRID = 1000;
const STEP_TOLERANCE = 1e-9;

const combinationsOf = (entries: [string, number[]][]): ParameterCombination[] =>
  entries.reduce<ParameterCombination[]>(
    (combinations, [name, values]) => combinations.flatMap((combination) => values.map((value) => ({ ...combination, [name]: value }))),
    [{}],
  );

const valuesInRange = ({ min, max, step }: ParameterRange): number[] => {
  const values: number[] = [];
  for (let value = min; value <= max; value += step) values.push(value);
  return values;
};

export const generateGrid = (grid: ParameterGrid): ParameterCombination[] => {
  const entries = Object.entries(grid);
  return entries.length === 0 ? [] : combinationsOf(entries);
};

export const combineRanges = (ranges: ParameterRange[]): ParameterCombination[] =>
  combinationsOf(ranges.map((range) => [range.name, valuesInRange(range)]));

export const steppedValues = (start: number, end: number, step = 1): number[] =>
  valuesInRange({ name: '', min: start, max: end + step * STEP_TOLERANCE, step }).map((value) => Math.round(value * 1000) / 1000);

export const parseNumberList = (list: string): number[] =>
  list.split(',').map((item) => parseFloat(item.trim())).filter((value) => !isNaN(value));

export const countCombinations = (grid: ParameterGrid): number =>
  Object.values(grid).reduce((total, values) => total * values.length, 1);

export const chunk = <Item>(items: Item[], size: number): Item[][] => {
  const chunks: Item[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
};

const validateValues = (name: string, values: unknown): void => {
  if (!Array.isArray(values)) throw new Error(`Parameter "${name}" must be an array`);
  if (values.length === 0) throw new Error(`Parameter "${name}" has no values`);

  const candidates: unknown[] = values;
  const invalid = candidates.findIndex((value) => typeof value !== 'number' || isNaN(value));
  if (invalid !== -1) throw new Error(`Parameter "${name}" contains invalid value: ${String(candidates[invalid])}`);
};

export const validateGrid = (grid: ParameterGrid): void => {
  const entries = Object.entries(grid);
  if (entries.length === 0) throw new Error('Parameter grid is empty');
  for (const [name, values] of entries) validateValues(name, values);

  const total = countCombinations(grid);
  if (total > LARGE_GRID) console.warn(`[Warning] Grid search will generate ${total} combinations. This may take a long time.`);
};
