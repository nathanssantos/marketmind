import type { Kline } from '@marketmind/types';
import { PineTS, type Context } from 'pinets';
import { mapKlineToPineTS } from '../pine/pine-klines';
import { readLastPlots, type StrategyPlots } from '../pine/strategy-plots';
import type { PineStrategy } from '../pine/types';
import { LIVE_STRATEGY } from './constants';
import type { LiveCandleSeries } from './live-candle-series';

const TICKER = 'MARKETMIND';

interface Evaluation {
  openTime: number;
  seedCount: number;
  plots: Promise<StrategyPlots>;
}

interface Session {
  pine: PineTS;
  context: Context;
  seedCount: number;
  openTime: number;
  updates: number;
}

export class LivePineStrategy {
  private session: Session | null = null;
  private latest: Evaluation | null = null;
  private lastOpenTime = 0;

  constructor(
    private readonly strategy: PineStrategy,
    private readonly series: LiveCandleSeries,
    private readonly interval: string,
  ) {}

  evaluateLastCandle(openTime = this.series.last?.openTime): Promise<StrategyPlots> {
    if (openTime === undefined) return Promise.reject(new Error(`No closed candle to evaluate ${this.strategy.metadata.id}`));
    const { seedCount } = this.series;
    if (this.latest?.openTime === openTime && this.latest.seedCount === seedCount) return this.latest.plots;

    const previous = this.latest?.plots ?? Promise.resolve();
    const plots = previous.then(() => this.evaluate(openTime), () => this.evaluate(openTime));
    const evaluation = { openTime, seedCount, plots };
    this.latest = evaluation;
    plots.catch(() => {
      this.session = null;
      if (this.latest === evaluation) this.latest = null;
    });
    return plots;
  }

  private async evaluate(openTime: number): Promise<StrategyPlots> {
    const { session } = this;
    if (session && session.openTime > openTime) return readLastPlots((await this.startSession(openTime)).context.plots);

    this.lastOpenTime = openTime;
    const canContinue =
      session !== null &&
      session.seedCount === this.series.seedCount &&
      session.updates < LIVE_STRATEGY.CANDLES_BEFORE_RESEED;

    if (canContinue && session.openTime === openTime) return readLastPlots(session.context.plots);
    if (canContinue && (await session.pine.updateTail(session.context))) {
      session.updates++;
      session.openTime = openTime;
      return readLastPlots(session.context.plots);
    }

    this.session = await this.startSession(openTime);
    return readLastPlots(this.session.context.plots);
  }

  private async startSession(openTime: number): Promise<Session> {
    const { series } = this;
    const { seedCount } = series;
    const source = {
      getMarketData: (_ticker: string, _timeframe: string, _limit?: number, since?: number) =>
        Promise.resolve(series.between(since ?? -Infinity, since === undefined ? openTime : this.lastOpenTime).map((kline: Kline) => mapKlineToPineTS(kline))),
      getSymbolInfo: () => Promise.resolve(null),
      getSupportedTimeframes: () => new Set<string>(),
      configure: () => undefined,
    };
    const pine = new PineTS(source as unknown as ConstructorParameters<typeof PineTS>[0], TICKER, this.interval);
    await pine.ready();
    const context = await pine.run(this.strategy.source);
    return { pine, context, seedCount, openTime, updates: 0 };
  }
}
