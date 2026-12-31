import type { Kline, SetupDirection, TradingSetup } from '@marketmind/types';
import { EXIT_CALCULATOR } from '../../constants';
import type { PineDetectionResult, PinePlotEntry, PineStrategy, StrategyPlots } from './types';

export type { StrategyPlots };

const PLOT = {
  signal: 'signal',
  stopLoss: 'stopLoss',
  takeProfit: 'takeProfit',
  confidence: 'confidence',
  exitSignal: 'exitSignal',
} as const;

const DEFAULT_CONFIDENCE = 70;
const MIN_STOP_DISTANCE_PERCENT = EXIT_CALCULATOR.MIN_STOP_DISTANCE_PERCENT / 100;
const DIRECTION_OF_SIGNAL: Readonly<Record<number, SetupDirection>> = { 1: 'LONG', [-1]: 'SHORT' };

type PlotEntries = (PinePlotEntry | null)[];
export type RawPlots = Record<string, { data?: PlotEntries } | PlotEntries | undefined>;

interface PlotThresholds {
  minConfidence: number;
  minRiskReward: number;
}

interface CandlePlots {
  strategy: PineStrategy;
  kline: Kline;
  klineIndex: number;
  plots: StrategyPlots;
  thresholds: PlotThresholds;
}

export const plotEntriesOf = (plots: RawPlots, name: keyof StrategyPlots): PlotEntries | undefined => {
  const plot = plots[PLOT[name]];
  if (!plot) return undefined;
  if (Array.isArray(plot)) return plot;
  return Array.isArray(plot.data) ? plot.data : undefined;
};

const numberOf = (entry: PinePlotEntry | null | undefined): number | null =>
  typeof entry?.value === 'number' && !Number.isNaN(entry.value) ? entry.value : null;

const readPlots = (read: (entries: PlotEntries | undefined) => PinePlotEntry | null | undefined, plots: RawPlots): StrategyPlots => ({
  signal: numberOf(read(plotEntriesOf(plots, 'signal'))),
  stopLoss: numberOf(read(plotEntriesOf(plots, 'stopLoss'))),
  takeProfit: numberOf(read(plotEntriesOf(plots, 'takeProfit'))),
  confidence: numberOf(read(plotEntriesOf(plots, 'confidence'))),
  exitSignal: numberOf(read(plotEntriesOf(plots, 'exitSignal'))),
});

export const readPlotsAt = (plots: unknown, index: number): StrategyPlots => readPlots((entries) => entries?.[index], plots as RawPlots);

export const readLastPlots = (plots: unknown): StrategyPlots => readPlots((entries) => entries?.at(-1), plots as RawPlots);

const withMinimumStopDistance = (entryPrice: number, stopLoss: number | null, direction: SetupDirection): number | null => {
  if (stopLoss === null) return null;
  const minDistance = entryPrice * MIN_STOP_DISTANCE_PERCENT;
  if (Math.abs(entryPrice - stopLoss) >= minDistance) return stopLoss;
  return direction === 'LONG' ? entryPrice - minDistance : entryPrice + minDistance;
};

const riskRewardOf = (entryPrice: number, stopLoss: number | null, takeProfit: number | null): number => {
  if (stopLoss === null || takeProfit === null) return 0;
  const risk = Math.abs(entryPrice - stopLoss);
  return risk === 0 ? 0 : Math.abs(takeProfit - entryPrice) / risk;
};

export const detectionOf = ({ strategy, kline, klineIndex, plots, thresholds }: CandlePlots): PineDetectionResult | null => {
  const direction = plots.signal === null ? undefined : DIRECTION_OF_SIGNAL[plots.signal];
  if (!direction) return null;

  const confidence = plots.confidence ?? DEFAULT_CONFIDENCE;
  const refused = { setup: null, confidence, triggerKlineIndex: klineIndex };
  if (confidence < thresholds.minConfidence) return refused;

  const entryPrice = parseFloat(kline.close);
  const stopLoss = withMinimumStopDistance(entryPrice, plots.stopLoss, direction);
  const riskRewardRatio = riskRewardOf(entryPrice, stopLoss, plots.takeProfit);
  if (riskRewardRatio > 0 && riskRewardRatio < thresholds.minRiskReward) return refused;

  const setup: TradingSetup = {
    id: `${strategy.metadata.id}-${klineIndex}-${Date.now()}`,
    type: strategy.metadata.id,
    direction,
    openTime: kline.openTime,
    entryPrice,
    stopLoss: stopLoss ?? undefined,
    takeProfit: plots.takeProfit ?? undefined,
    riskRewardRatio,
    confidence,
    volumeConfirmation: false,
    indicatorConfluence: 0,
    klineIndex,
    setupData: { source: 'pine', strategyName: strategy.metadata.name },
    visible: true,
    source: 'algorithm',
  };
  return { setup, confidence, triggerKlineIndex: klineIndex };
};
