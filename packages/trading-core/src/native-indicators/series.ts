export type NumberSeries = number[];

const seriesOf = (length: number, valueAt: (index: number) => number): NumberSeries => {
  const series = new Array<number>(length);
  for (let index = 0; index < length; index += 1) series[index] = valueAt(index);
  return series;
};

export const combineSeries = (left: NumberSeries, right: NumberSeries, combine: (left: number, right: number) => number): NumberSeries =>
  seriesOf(left.length, (index) => combine(left[index]!, right[index]!));

const firstValidIndex = (source: NumberSeries): number => {
  const index = source.findIndex((value) => !Number.isNaN(value));
  return index === -1 ? source.length : index;
};

export const smaSeries = (source: NumberSeries, period: number): NumberSeries => {
  const result = new Array<number>(source.length).fill(NaN);
  const start = firstValidIndex(source);
  let sum = 0;
  for (let index = start; index < source.length; index += 1) {
    sum += source[index]!;
    if (index - start >= period) sum -= source[index - period]!;
    if (index - start >= period - 1) result[index] = sum / period;
  }
  return result;
};

const smoothedSeries = (source: NumberSeries, period: number, alpha: number): NumberSeries => {
  const result = new Array<number>(source.length).fill(NaN);
  const start = firstValidIndex(source);
  const seedIndex = start + period - 1;
  let sum = 0;
  let previous = NaN;
  for (let index = start; index < source.length; index += 1) {
    const value = source[index]!;
    if (index < seedIndex) {
      sum += value;
      continue;
    }
    previous = index === seedIndex ? (sum + value) / period : alpha * value + (1 - alpha) * previous;
    result[index] = previous;
  }
  return result;
};

export const emaSeries = (source: NumberSeries, period: number): NumberSeries => smoothedSeries(source, period, 2 / (period + 1));

export const rmaSeries = (source: NumberSeries, period: number): NumberSeries => smoothedSeries(source, period, 1 / period);

export const wmaSeries = (source: NumberSeries, period: number): NumberSeries => {
  const result = new Array<number>(source.length).fill(NaN);
  const totalWeight = (period * (period + 1)) / 2;
  for (let index = firstValidIndex(source) + period - 1; index < source.length; index += 1) {
    let sum = 0;
    for (let offset = 0; offset < period; offset += 1) sum += source[index - offset]! * (period - offset);
    result[index] = sum / totalWeight;
  }
  return result;
};

const extremeSeries = (source: NumberSeries, period: number, beats: (candidate: number, current: number) => boolean): NumberSeries => {
  const result = new Array<number>(source.length).fill(NaN);
  const candidates = new Array<number>(source.length);
  const start = firstValidIndex(source);
  let head = 0;
  let tail = 0;
  for (let index = start; index < source.length; index += 1) {
    while (tail > head && !beats(source[candidates[tail - 1]!]!, source[index]!)) tail -= 1;
    candidates[tail] = index;
    tail += 1;
    if (candidates[head]! <= index - period) head += 1;
    if (index - start >= period - 1) result[index] = source[candidates[head]!]!;
  }
  return result;
};

export const highestSeries = (source: NumberSeries, period: number): NumberSeries =>
  extremeSeries(source, period, (candidate, current) => candidate > current);

export const lowestSeries = (source: NumberSeries, period: number): NumberSeries =>
  extremeSeries(source, period, (candidate, current) => candidate < current);

export const changeSeries = (source: NumberSeries, distance = 1): NumberSeries =>
  seriesOf(source.length, (index) => (index < distance ? NaN : source[index]! - source[index - distance]!));

export const meanDeviationSeries = (source: NumberSeries, period: number): NumberSeries => {
  const means = smaSeries(source, period);
  return seriesOf(source.length, (index) => {
    const mean = means[index]!;
    if (Number.isNaN(mean)) return NaN;
    let sum = 0;
    for (let offset = 0; offset < period; offset += 1) sum += Math.abs(source[index - offset]! - mean);
    return sum / period;
  });
};

export const standardDeviationSeries = (source: NumberSeries, period: number): NumberSeries => {
  const means = smaSeries(source, period);
  return seriesOf(source.length, (index) => {
    const mean = means[index]!;
    if (Number.isNaN(mean)) return NaN;
    let sum = 0;
    for (let offset = 0; offset < period; offset += 1) sum += (source[index - offset]! - mean) ** 2;
    return Math.sqrt(sum / period);
  });
};

export const mapSeries = (source: NumberSeries, map: (value: number, index: number) => number): NumberSeries =>
  seriesOf(source.length, (index) => map(source[index]!, index));
