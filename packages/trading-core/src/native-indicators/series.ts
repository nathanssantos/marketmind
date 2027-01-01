export type NumberSeries = number[];

const MISSING = NaN;

export const isMissing = (value: number): boolean => Number.isNaN(value);

export const valueAt = (series: NumberSeries, index: number): number => series[index] ?? MISSING;

const seriesOf = (length: number, valueOf: (index: number) => number): NumberSeries => {
  const series = new Array<number>(length);
  for (let index = 0; index < length; index += 1) series[index] = valueOf(index);
  return series;
};

export const withNulls = (series: NumberSeries): (number | null)[] => series.map((value) => (isMissing(value) ? null : value));

export const mapSeries = (source: NumberSeries, map: (value: number, index: number) => number): NumberSeries =>
  seriesOf(source.length, (index) => map(valueAt(source, index), index));

export const combineSeries = (left: NumberSeries, right: NumberSeries, combine: (left: number, right: number) => number): NumberSeries =>
  seriesOf(left.length, (index) => combine(valueAt(left, index), valueAt(right, index)));

export const displacedSeries = (source: NumberSeries, distance: number): NumberSeries =>
  seriesOf(source.length, (index) => valueAt(source, index - distance));

const firstValidIndex = (source: NumberSeries): number => {
  const index = source.findIndex((value) => !isMissing(value));
  return index === -1 ? source.length : index;
};

export const smaSeries = (source: NumberSeries, period: number): NumberSeries => {
  const result = new Array<number>(source.length).fill(MISSING);
  const start = firstValidIndex(source);
  let sum = 0;
  for (let index = start; index < source.length; index += 1) {
    sum += valueAt(source, index);
    if (index - start >= period) sum -= valueAt(source, index - period);
    if (index - start >= period - 1) result[index] = sum / period;
  }
  return result;
};

export const smoothedSeries = (
  source: NumberSeries,
  period: number,
  blend: (previous: number, value: number) => number,
): NumberSeries => {
  const result = new Array<number>(source.length).fill(MISSING);
  const start = firstValidIndex(source);
  const seedIndex = start + period - 1;
  let sum = 0;
  let previous = MISSING;
  for (let index = start; index < source.length; index += 1) {
    const value = valueAt(source, index);
    if (index < seedIndex) {
      sum += value;
      continue;
    }
    previous = index === seedIndex ? (sum + value) / period : blend(previous, value);
    result[index] = previous;
  }
  return result;
};

const exponentialBlend = (weight: number) => (previous: number, value: number): number => weight * value + (1 - weight) * previous;

const emaWeight = (period: number): number => 2 / (period + 1);

export const emaSeries = (source: NumberSeries, period: number): NumberSeries =>
  smoothedSeries(source, period, exponentialBlend(emaWeight(period)));

export const rmaSeries = (source: NumberSeries, period: number): NumberSeries =>
  smoothedSeries(source, period, exponentialBlend(1 / period));

export const emaFromFirstValueSeries = (source: NumberSeries, period: number): NumberSeries => {
  const blend = exponentialBlend(emaWeight(period));
  let previous = MISSING;
  return mapSeries(source, (value) => {
    previous = isMissing(previous) ? value : blend(previous, value);
    return previous;
  });
};

const windowSeries = (source: NumberSeries, period: number, valueOfWindow: (end: number) => number): NumberSeries => {
  const firstFullWindow = firstValidIndex(source) + period - 1;
  return seriesOf(source.length, (end) => (end < firstFullWindow ? MISSING : valueOfWindow(end)));
};

export const windowSumSeries = (source: NumberSeries, period: number): NumberSeries =>
  windowSeries(source, period, (end) => {
    let sum = 0;
    for (let index = end - period + 1; index <= end; index += 1) sum += valueAt(source, index);
    return sum;
  });

export const wmaSeries = (source: NumberSeries, period: number): NumberSeries => {
  const totalWeight = (period * (period + 1)) / 2;
  return windowSeries(source, period, (end) => {
    let sum = 0;
    for (let offset = 0; offset < period; offset += 1) sum += valueAt(source, end - offset) * (period - offset);
    return sum / totalWeight;
  });
};

type Beats = (candidate: number, current: number) => boolean;

const isHigher: Beats = (candidate, current) => candidate > current;
const isLower: Beats = (candidate, current) => candidate < current;

const extremeIndexSeries = (source: NumberSeries, period: number, beats: Beats): NumberSeries => {
  const result = new Array<number>(source.length).fill(MISSING);
  const candidates = new Array<number>(source.length);
  const start = firstValidIndex(source);
  let head = 0;
  let tail = 0;
  for (let index = start; index < source.length; index += 1) {
    while (tail > head && !beats(valueAt(source, valueAt(candidates, tail - 1)), valueAt(source, index))) tail -= 1;
    candidates[tail] = index;
    tail += 1;
    if (valueAt(candidates, head) <= index - period) head += 1;
    if (index - start >= period - 1) result[index] = valueAt(candidates, head);
  }
  return result;
};

const barsSince = (indices: NumberSeries): NumberSeries => mapSeries(indices, (extremeIndex, index) => index - extremeIndex);

export const barsSinceHighestSeries = (source: NumberSeries, period: number): NumberSeries =>
  barsSince(extremeIndexSeries(source, period, isHigher));

export const barsSinceLowestSeries = (source: NumberSeries, period: number): NumberSeries =>
  barsSince(extremeIndexSeries(source, period, isLower));

export const highestSeries = (source: NumberSeries, period: number): NumberSeries =>
  mapSeries(extremeIndexSeries(source, period, isHigher), (index) => valueAt(source, index));

export const lowestSeries = (source: NumberSeries, period: number): NumberSeries =>
  mapSeries(extremeIndexSeries(source, period, isLower), (index) => valueAt(source, index));

export const changeSeries = (source: NumberSeries, distance = 1): NumberSeries =>
  mapSeries(source, (value, index) => value - valueAt(source, index - distance));

const deviationSeries = (
  source: NumberSeries,
  period: number,
  sizeOf: (distance: number) => number,
): NumberSeries => {
  const means = smaSeries(source, period);
  return mapSeries(means, (mean, end) => {
    if (isMissing(mean)) return MISSING;
    let sum = 0;
    for (let offset = 0; offset < period; offset += 1) sum += sizeOf(valueAt(source, end - offset) - mean);
    return sum / period;
  });
};

export const meanDeviationSeries = (source: NumberSeries, period: number): NumberSeries => deviationSeries(source, period, Math.abs);

export const standardDeviationSeries = (source: NumberSeries, period: number): NumberSeries =>
  mapSeries(deviationSeries(source, period, (distance) => distance ** 2), Math.sqrt);
