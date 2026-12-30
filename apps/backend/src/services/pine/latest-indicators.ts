import { TIME_MS, type Kline } from '@marketmind/types';
import { PineIndicatorService } from './PineIndicatorService';

type SingleIndicatorType = Parameters<PineIndicatorService['compute']>[0];
type MultiIndicatorType = Parameters<PineIndicatorService['computeMulti']>[0];
type IndicatorType = SingleIndicatorType | MultiIndicatorType;
type IndicatorParams = Record<string, number>;
type Series = (number | null)[];

export const MAX_INDICATOR_KLINES = 2_000;

const EXPONENTIAL_WARMUP = 11;
const WILDER_WARMUP = 2 * EXPONENTIAL_WARMUP;
const DEFAULT_LATEST = 50;
export const STOCHASTIC_HISTORY = 250;

interface LatestOptions {
  latest?: number;
}

interface WindowRequest {
  type: IndicatorType;
  klines: Kline[];
  params: IndicatorParams;
  latest: number;
}

const periodOf = (params: IndicatorParams): number => params['period'] ?? MAX_INDICATOR_KLINES;

const klinesSinceUtcDayStart = (klines: Kline[]): number => {
  const newest = klines[klines.length - 1];
  if (!newest) return 0;
  const dayStart = Math.floor(newest.openTime / TIME_MS.DAY) * TIME_MS.DAY;
  return klines.length - klines.findIndex(({ openTime }) => openTime >= dayStart);
};

const WARMUP_KLINES: Partial<Record<IndicatorType, (request: WindowRequest) => number>> = {
  ema: ({ params }) => EXPONENTIAL_WARMUP * periodOf(params),
  rsi: ({ params }) => WILDER_WARMUP * periodOf(params),
  atr: ({ params }) => WILDER_WARMUP * periodOf(params),
  dmi: ({ params }) => 2 * WILDER_WARMUP * periodOf(params),
  bb: ({ params }) => periodOf(params),
  stoch: ({ params }) => 2 * periodOf(params),
  highest: ({ params }) => periodOf(params),
  lowest: ({ params }) => periodOf(params),
  mfi: ({ params }) => 2 * periodOf(params),
  obv: () => 1,
  vwap: ({ klines }) => klinesSinceUtcDayStart(klines),
};

export const indicatorWindow = {
  klinesFor: (request: WindowRequest): number => {
    const warmup = WARMUP_KLINES[request.type]?.(request) ?? MAX_INDICATOR_KLINES;
    return Math.min(MAX_INDICATOR_KLINES, warmup + request.latest);
  },
};

export class LatestIndicators {
  private service = new PineIndicatorService();
  private computed = new WeakMap<Kline[], Map<string, Promise<unknown>>>();

  compute(type: SingleIndicatorType, klines: Kline[], params: IndicatorParams = {}, { latest = DEFAULT_LATEST }: LatestOptions = {}): Promise<Series> {
    const window = indicatorWindow.klinesFor({ type, klines, params, latest });
    return this.once(klines, `${type}:${JSON.stringify(params)}:${window}`, async () =>
      alignedTo(klines, window, await this.service.compute(type, klines.slice(-window), params)));
  }

  computeMulti(type: MultiIndicatorType, klines: Kline[], params: IndicatorParams = {}, { latest = DEFAULT_LATEST }: LatestOptions = {}): Promise<Record<string, Series>> {
    const window = indicatorWindow.klinesFor({ type, klines, params, latest });
    return this.once(klines, `${type}:${JSON.stringify(params)}:${window}`, async () => {
      const outputs = await this.service.computeMulti(type, klines.slice(-window), params);
      return Object.fromEntries(Object.entries(outputs).map(([name, series]) => [name, alignedTo(klines, window, series)]));
    });
  }

  private once<T>(klines: Kline[], key: string, compute: () => Promise<T>): Promise<T> {
    const computed = this.computed.get(klines) ?? new Map<string, Promise<unknown>>();
    this.computed.set(klines, computed);
    const known = computed.get(key) as Promise<T> | undefined;
    if (known) return known;

    const computing = compute();
    computed.set(key, computing);
    return computing;
  }
}

const alignedTo = (klines: Kline[], window: number, series: Series): Series =>
  klines.length <= window ? series : [...new Array<null>(klines.length - window).fill(null), ...series];

export const latestIndicators = new LatestIndicators();
