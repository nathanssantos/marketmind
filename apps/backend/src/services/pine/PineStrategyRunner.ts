import { Indicator, PineTS } from 'pinets';
import { PineMarketProvider } from './PineMarketProvider';
import type { Kline } from '@marketmind/types';
import { mapKlineToPineTS } from './pine-klines';
import { detectionOf, plotEntriesOf, readPlotsAt, type RawPlots } from './strategy-plots';
import type { PineDetectionResult, PineRunOptions, PineStrategy, StrategyPlots } from './types';

const DEFAULT_MIN_CONFIDENCE = 50;
const DEFAULT_MIN_RISK_REWARD = 1.0;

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
    const detectionsIn = (count: number, plotsAt: (index: number) => StrategyPlots): PineDetectionResult[] =>
      klines.slice(0, count).flatMap((kline, klineIndex) => detectionOf({ strategy, kline, klineIndex, plots: plotsAt(klineIndex), thresholds }) ?? []);

    if (strategy.plotsOf) {
      const plots = strategy.plotsOf(klines);
      return detectionsIn(plots.length, (index) => plots[index]!);
    }

    const primaryTimeframe = options?.primaryTimeframe ?? '1h';
    const hasSecondary = options?.secondaryKlines
      && Object.keys(options.secondaryKlines).length > 0;

    let pine: PineTS;
    if (hasSecondary) {
      // Multi-TF mode: route through a Provider so PineTS can resolve
      // `request.security(...)` against our pre-loaded HTF klines.
      // Includes the primary klines under its own label so PineTS's
      // sub-context initialization works for both directions of TF
      // comparison (LTF ↔ HTF).
      const provider = new PineMarketProvider({
        [primaryTimeframe]: klines,
        ...options.secondaryKlines,
      });
      pine = new PineTS(provider, 'MARKETMIND', primaryTimeframe);
    } else {
      // Single-TF backward-compat path: array form is faster
      // (no Provider setup roundtrip) and identical for strategies
      // that never call `request.security`.
      const pineTSKlines = klines.map(mapKlineToPineTS);
      pine = new PineTS(pineTSKlines, 'MARKETMIND', primaryTimeframe);
    }
    await pine.ready();

    // Strategy parameter overrides: when `parameterOverrides` is set, wrap
    // the source in an `Indicator(source, inputs)` so PineTS substitutes
    // the matching `input.int/float/bool/string` defaults at runtime. Used
    // both for backtest config-driven sweeps (optimization) and for
    // backtest pipeline smoke tests where the strategy's built-in
    // thresholds are too tight for a meaningful sample size.
    const overrides = options?.parameterOverrides;
    const runnable = overrides && Object.keys(overrides).length > 0
      ? new Indicator(strategy.source, overrides)
      : strategy.source;
    const ctx = await pine.run(runnable);
    const plots = ctx.plots as RawPlots;
    const results = detectionsIn(plotEntriesOf(plots, 'signal')?.length ?? 0, (index) => readPlotsAt(plots, index));

    const exitSignals = plotEntriesOf(plots, 'exitSignal')?.map((entry) => entry?.value ?? null);
    if (exitSignals) for (const result of results) if (result.setup) result.exitSignals = exitSignals;

    return results;
  }

  async detectAtIndex(
    strategy: PineStrategy,
    klines: Kline[],
    targetIndex: number,
    options?: PineRunOptions
  ): Promise<PineDetectionResult> {
    const results = await this.detectSignals(
      strategy,
      klines.slice(0, targetIndex + 1),
      options
    );

    const match = results.find((r) => r.triggerKlineIndex === targetIndex);
    return match ?? { setup: null, confidence: 0 };
  }
}
