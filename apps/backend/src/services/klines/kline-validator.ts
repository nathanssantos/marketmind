import type { StoredKline } from './stored-klines';

const MIN_VOLUME_FOR_VALIDITY = 0.01;
const MIN_RANGE_RATIO = 0.05;
const MIN_VOLUME_THRESHOLD = 0.0001;
const SPIKE_THRESHOLD_PERCENT = 0.15;
const VOLUME_ANOMALY_RATIO = 0.01;
const RANGE_ANOMALY_RATIO = 0.05;
const SAME_PRICE_TOLERANCE = 0.00001;

export const OHLC_TOLERANCE = 0.001;
export const VOLUME_TOLERANCE = 0.9;

const PRICE_FIELDS = ['open', 'high', 'low', 'close'] as const;

export type OHLCField = (typeof PRICE_FIELDS)[number] | 'volume';

export type OHLCData = Record<OHLCField, string>;

type OHLCNumbers = Record<OHLCField, number>;

export interface OHLCComparisonResult {
  hasMismatch: boolean;
  mismatchFields: OHLCField[];
  ws: OHLCNumbers;
  rest: OHLCNumbers;
}

const numbersOf = ({ open, high, low, close, volume }: OHLCData): OHLCNumbers => ({
  open: parseFloat(open),
  high: parseFloat(high),
  low: parseFloat(low),
  close: parseFloat(close),
  volume: parseFloat(volume),
});

const differingFields = (candle: OHLCNumbers, reference: OHLCNumbers): OHLCField[] => {
  const prices = PRICE_FIELDS.filter((field) => Math.abs(candle[field] - reference[field]) / reference[field] > OHLC_TOLERANCE);
  return candle.volume < reference.volume * VOLUME_TOLERANCE ? ['volume', ...prices] : prices;
};

export const compareOHLC = (wsData: OHLCData, restData: OHLCData): OHLCComparisonResult => {
  const ws = numbersOf(wsData);
  const rest = numbersOf(restData);
  const mismatchFields = differingFields(ws, rest);
  return { hasMismatch: mismatchFields.length > 0, mismatchFields, ws, rest };
};

export interface StoredKlineMismatch {
  field: OHLCField;
  dbValue: number;
  apiValue: number;
}

export const mismatchesWithExchange = (stored: OHLCData, exchange: OHLCData): StoredKlineMismatch[] => {
  const dbValues = numbersOf(stored);
  const apiValues = numbersOf(exchange);
  return differingFields(dbValues, apiValues)
    .filter((field) => apiValues[field] > 0)
    .map((field) => ({ field, dbValue: dbValues[field], apiValue: apiValues[field] }));
};

export interface ValidationResult {
  isValid: boolean;
  reason?: string;
  shouldFetchFromAPI?: boolean;
}

export interface CorruptedKline {
  openTime: Date;
  reason: string;
}

type VolumeAndRange = Pick<OHLCData, 'volume' | 'high' | 'low'>;

const rangeOf = ({ high, low }: VolumeAndRange): number => parseFloat(high) - parseFloat(low);

const suspicious = (reason: string): ValidationResult => ({ isValid: false, reason, shouldFetchFromAPI: true });

const describeLowRatio = (ratio: number): string => `${(ratio * 100).toFixed(2)}% < ${MIN_RANGE_RATIO * 100}%`;

export const validateStreamedKline = (newData: VolumeAndRange, existingData?: VolumeAndRange): ValidationResult => {
  const newVolume = parseFloat(newData.volume);
  if (newVolume < MIN_VOLUME_FOR_VALIDITY) return suspicious(`Low volume: ${newVolume} < ${MIN_VOLUME_FOR_VALIDITY}`);
  if (!existingData) return { isValid: true };

  const existingVolume = parseFloat(existingData.volume);
  const volumeRatio = newVolume / existingVolume;
  if (existingVolume > 0 && volumeRatio < MIN_RANGE_RATIO) return suspicious(`Volume ratio too low: ${describeLowRatio(volumeRatio)}`);

  const existingRange = rangeOf(existingData);
  const rangeRatio = rangeOf(newData) / existingRange;
  if (existingRange > 0 && rangeRatio < MIN_RANGE_RATIO) return suspicious(`Range ratio too low: ${describeLowRatio(rangeRatio)}`);

  return { isValid: true };
};

const corruptionReasonOf = ({ open, high, low, close, volume }: OHLCNumbers): string | null => {
  if ([open, high, low, close, volume].some(isNaN)) return 'NaN values';
  if (Math.min(open, high, low, close) <= 0) return 'Zero or negative prices';
  if (volume < MIN_VOLUME_THRESHOLD) return `Zero or negligible volume: ${volume}`;
  if (low > high) return 'Low > High';
  if (open > high || open < low) return 'Open outside High/Low range';
  if (close > high || close < low) return 'Close outside High/Low range';
  return high === low ? 'Flat candle (O=H=L=C) - likely corrupted' : null;
};

export const corruptionOf = (kline: StoredKline): CorruptedKline | null => {
  const reason = corruptionReasonOf(numbersOf(kline));
  return reason === null ? null : { openTime: kline.openTime, reason };
};

export const staleCorruptionOf = (
  kline: StoredKline,
  prevKline: StoredKline | null,
  nextKline: StoredKline | null,
): CorruptedKline | null => {
  const { open, high, low, close } = numbersOf(kline);
  const neighbors = [prevKline, nextKline].filter((neighbor) => neighbor !== null);
  const highEqualsOpen = Math.abs(high - open) < SAME_PRICE_TOLERANCE;
  const lowEqualsOpen = Math.abs(low - open) < SAME_PRICE_TOLERANCE;
  const stale = (evidence: string): CorruptedKline => ({ openTime: kline.openTime, reason: `Stale candle: ${evidence}` });

  if (highEqualsOpen && lowEqualsOpen) return high === low && high === close ? stale('All OHLC values equal (incomplete data)') : null;
  if (neighbors.length === 0) return null;
  if (highEqualsOpen && neighbors.every((neighbor) => parseFloat(neighbor.high) > high)) return stale('High equals Open (likely incomplete data)');
  if (lowEqualsOpen && neighbors.every((neighbor) => parseFloat(neighbor.low) < low)) return stale('Low equals Open (likely incomplete data)');
  return null;
};

const averageOf = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

const activityAnomalyOf = (kline: StoredKline, neighbors: StoredKline[]): string | null => {
  const describe = (value: number, average: number): string =>
    `${value.toFixed(2)} vs avg ${average.toFixed(2)} (${((value / average) * 100).toFixed(2)}%)`;

  const volume = parseFloat(kline.volume);
  const averageVolume = averageOf(neighbors.map((neighbor) => parseFloat(neighbor.volume)));
  if (averageVolume > 0 && volume / averageVolume < VOLUME_ANOMALY_RATIO) {
    return `Anomalous low volume: ${describe(volume, averageVolume)}`;
  }

  const range = rangeOf(kline);
  const averageRange = averageOf(neighbors.map(rangeOf));
  return averageRange > 0 && range / averageRange < RANGE_ANOMALY_RATIO
    ? `Anomalous small range: ${describe(range, averageRange)}`
    : null;
};

const priceSpikeOf = (kline: StoredKline, neighbors: StoredKline[]): string | null => {
  const { high, low, close } = numbersOf(kline);
  const neighborPrices = neighbors.map(numbersOf).flatMap((neighbor) => [neighbor.close, neighbor.high, neighbor.low]);
  const averagePrice = averageOf(neighborPrices);
  const highestPrice = Math.max(...neighborPrices);
  const lowestPrice = Math.min(...neighborPrices);
  const describe = (deviation: number): string => `${(deviation * 100).toFixed(1)}%`;

  const closeDeviation = Math.abs(close - averagePrice) / averagePrice;
  if (closeDeviation > SPIKE_THRESHOLD_PERCENT) return `Close price spike: ${describe(closeDeviation)} deviation`;
  const highDeviation = (high - highestPrice) / highestPrice;
  if (highDeviation > SPIKE_THRESHOLD_PERCENT) return `High price spike: ${describe(highDeviation)} above neighbors`;
  const lowDeviation = (lowestPrice - low) / lowestPrice;
  return lowDeviation > SPIKE_THRESHOLD_PERCENT ? `Low price spike: ${describe(lowDeviation)} below neighbors` : null;
};

export const spikeCorruptionOf = (
  kline: StoredKline,
  prevKline: StoredKline | null,
  nextKline: StoredKline | null,
): CorruptedKline | null => {
  const neighbors = [prevKline, nextKline].filter((neighbor) => neighbor !== null);
  if (neighbors.length === 0) return null;
  const reason = activityAnomalyOf(kline, neighbors) ?? priceSpikeOf(kline, neighbors);
  return reason === null ? null : { openTime: kline.openTime, reason };
};
