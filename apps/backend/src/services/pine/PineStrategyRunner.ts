import { Indicator, PineTS } from 'pinets';
import { PineMarketProvider } from './PineMarketProvider';
import type { Kline } from '@marketmind/types';
import { mapKlineToPineTS } from './pine-klines';
import { detectionOf, plotEntriesOf, readPlotsAt, type RawPlots } from './strategy-plots';
import type { PineDetectionResult, PineRunOptions, PineStrategy, StrategyPlots } from './types';

const DEFAULT_MIN_CONFIDENCE = 50;
const DEFAULT_MIN_RISK_REWARD = 1.0;
const DEFAULT_TIMEFRAME = '1h';

const createPine = (klines: Kline[], { primaryTimeframe = DEFAULT_TIMEFRAME, secondaryKlines = {} }: PineRunOptions = {}): PineTS => {
  if (Object.keys(secondaryKlines).length === 0) return new PineTS(klines.map(mapKlineToPineTS), 'MARKETMIND', primaryTimeframe);
  return new PineTS(new PineMarketProvider({ [primaryTimeframe]: klines, ...secondaryKlines }), 'MARKETMIND', primaryTimeframe);
};

export class PineStrategyRunner {
  async detectSignals(
    strategy: PineStrategy,
    klines: Kline[],
    options?: PineRunOptions
  ): Promise<PineDetectionResult[]> {
    if (klines.length === 0) return [];
    const thresholds = {
      minConfidence: options?.minConfidence ?? DEFAULT_MIN_CONFIDENCE,
      minRiskReward: options?.minRiskReward ?? DEFAULT_MIN_RISK_REWARD,
    };
    const detectionsIn = (plotsByCandle: StrategyPlots[]): PineDetectionResult[] =>
      klines.flatMap((kline, klineIndex) => {
        const plots = plotsByCandle[klineIndex];
        return plots ? (detectionOf({ strategy, kline, klineIndex, plots, thresholds }) ?? []) : [];
      });

    if (strategy.plotsOf) return detectionsIn(strategy.plotsOf(klines));

    const pine = createPine(klines, options);
    await pine.ready();

    const overrides = options?.parameterOverrides;
    const runnable = overrides && Object.keys(overrides).length > 0
      ? new Indicator(strategy.source, overrides)
      : strategy.source;
    const ctx = await pine.run(runnable);
    const plots = ctx.plots as RawPlots;
    const results = detectionsIn((plotEntriesOf(plots, 'signal') ?? []).map((_, index) => readPlotsAt(plots, index)));

    const exitSignals = plotEntriesOf(plots, 'exitSignal')?.map((entry) => entry?.value ?? null);
    if (exitSignals) for (const result of results) if (result.setup) result.exitSignals = exitSignals;

    return results;
  }
}
