import type { BacktestTrade } from '@marketmind/types';
import { ascending, mean, median, percentile, standardDeviation } from './statistics';

export interface MonteCarloConfig {
  numSimulations: number;
  confidenceLevel: number;
}

export interface SimulationRun {
  runIndex: number;
  finalEquity: number;
  maxDrawdown: number;
  sharpeRatio: number;
  profitFactor: number;
  totalReturn: number;
  trades: BacktestTrade[];
}

interface Interval {
  lower: number;
  upper: number;
}

export interface MonteCarloResult {
  simulations: SimulationRun[];
  statistics: {
    meanFinalEquity: number;
    medianFinalEquity: number;
    stdDevFinalEquity: number;
    meanMaxDrawdown: number;
    medianMaxDrawdown: number;
    meanSharpeRatio: number;
    medianSharpeRatio: number;
    meanTotalReturn: number;
    medianTotalReturn: number;
  };
  confidenceIntervals: {
    finalEquity: Interval;
    maxDrawdown: Interval;
    sharpeRatio: Interval;
    totalReturn: Interval;
  };
  probabilities: {
    profitableProbability: number;
    drawdownExceeds10Percent: number;
    drawdownExceeds20Percent: number;
    drawdownExceeds30Percent: number;
    returnExceeds10Percent: number;
    returnExceeds20Percent: number;
    returnExceeds50Percent: number;
  };
  worstCase: SimulationRun;
  bestCase: SimulationRun;
  medianCase: SimulationRun;
}

const DEFAULT_CONFIG: MonteCarloConfig = {
  numSimulations: 1000,
  confidenceLevel: 0.95,
};

const TRADING_DAYS_PER_YEAR = 252;
const SHARE = { TENTH: 0.1, FIFTH: 0.2, THREE_TENTHS: 0.3, HALF: 0.5 } as const;

const pnlOf = ({ pnl }: BacktestTrade): number => pnl ?? 0;

const shuffle = (trades: BacktestTrade[]): BacktestTrade[] => {
  const shuffled = [...trades];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const target = Math.floor(Math.random() * (index + 1));
    const [current, swapped] = [shuffled[index], shuffled[target]];
    if (!current || !swapped) continue;
    shuffled[index] = swapped;
    shuffled[target] = current;
  }
  return shuffled;
};

const sharpeRatioOf = (trades: BacktestTrade[], initialCapital: number): number => {
  const returns = trades.map((trade) => pnlOf(trade) / initialCapital);
  const deviation = standardDeviation(returns);
  return deviation === 0 ? 0 : (mean(returns) / deviation) * Math.sqrt(TRADING_DAYS_PER_YEAR);
};

const profitFactorOf = (trades: BacktestTrade[]): number => {
  const pnls = trades.map(pnlOf);
  const grossProfit = pnls.filter((pnl) => pnl > 0).reduce((sum, pnl) => sum + pnl, 0);
  const grossLoss = Math.abs(pnls.filter((pnl) => pnl <= 0).reduce((sum, pnl) => sum + pnl, 0));
  return grossLoss > 0 ? grossProfit / grossLoss : 0;
};

const simulateRun = (trades: BacktestTrade[], initialCapital: number, runIndex: number): SimulationRun => {
  let equity = initialCapital;
  let peak = initialCapital;
  let maxDrawdown = 0;
  for (const trade of trades) {
    equity += pnlOf(trade);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
  }

  return {
    runIndex,
    finalEquity: equity,
    maxDrawdown,
    sharpeRatio: sharpeRatioOf(trades, initialCapital),
    profitFactor: profitFactorOf(trades),
    totalReturn: (equity - initialCapital) / initialCapital,
    trades,
  };
};

const statisticsOf = (simulations: SimulationRun[]): MonteCarloResult['statistics'] => {
  const finalEquities = simulations.map(({ finalEquity }) => finalEquity);
  const maxDrawdowns = simulations.map(({ maxDrawdown }) => maxDrawdown);
  const sharpeRatios = simulations.map(({ sharpeRatio }) => sharpeRatio);
  const totalReturns = simulations.map(({ totalReturn }) => totalReturn);

  return {
    meanFinalEquity: mean(finalEquities),
    medianFinalEquity: median(finalEquities),
    stdDevFinalEquity: standardDeviation(finalEquities),
    meanMaxDrawdown: mean(maxDrawdowns),
    medianMaxDrawdown: median(maxDrawdowns),
    meanSharpeRatio: mean(sharpeRatios),
    medianSharpeRatio: median(sharpeRatios),
    meanTotalReturn: mean(totalReturns),
    medianTotalReturn: median(totalReturns),
  };
};

const confidenceIntervalsOf = (simulations: SimulationRun[], confidenceLevel: number): MonteCarloResult['confidenceIntervals'] => {
  const tail = (1 - confidenceLevel) / 2;
  const intervalOf = (values: number[]): Interval => {
    const sorted = ascending(values);
    return { lower: percentile(sorted, tail), upper: percentile(sorted, 1 - tail) };
  };

  return {
    finalEquity: intervalOf(simulations.map(({ finalEquity }) => finalEquity)),
    maxDrawdown: intervalOf(simulations.map(({ maxDrawdown }) => maxDrawdown)),
    sharpeRatio: intervalOf(simulations.map(({ sharpeRatio }) => sharpeRatio)),
    totalReturn: intervalOf(simulations.map(({ totalReturn }) => totalReturn)),
  };
};

const probabilitiesOf = (simulations: SimulationRun[]): MonteCarloResult['probabilities'] => {
  const probabilityOf = (happened: (run: SimulationRun) => boolean): number => simulations.filter(happened).length / simulations.length;
  const drawdownAbove = (share: number): number => probabilityOf(({ maxDrawdown }) => maxDrawdown > share);
  const returnAbove = (share: number): number => probabilityOf(({ totalReturn }) => totalReturn > share);

  return {
    profitableProbability: returnAbove(0),
    drawdownExceeds10Percent: drawdownAbove(SHARE.TENTH),
    drawdownExceeds20Percent: drawdownAbove(SHARE.FIFTH),
    drawdownExceeds30Percent: drawdownAbove(SHARE.THREE_TENTHS),
    returnExceeds10Percent: returnAbove(SHARE.TENTH),
    returnExceeds20Percent: returnAbove(SHARE.FIFTH),
    returnExceeds50Percent: returnAbove(SHARE.HALF),
  };
};

export const simulateMonteCarlo = (
  trades: BacktestTrade[],
  initialCapital: number,
  { numSimulations, confidenceLevel }: MonteCarloConfig = DEFAULT_CONFIG,
): MonteCarloResult => {
  if (trades.length === 0) throw new Error('No trades to simulate');

  const simulations = Array.from({ length: numSimulations }, (_, runIndex) => simulateRun(shuffle(trades), initialCapital, runIndex));
  const byEquity = [...simulations].sort((a, b) => a.finalEquity - b.finalEquity);
  const worstCase = byEquity[0];
  const bestCase = byEquity.at(-1);
  const medianCase = byEquity[Math.floor(byEquity.length / 2)];
  if (!worstCase || !bestCase || !medianCase) throw new Error('Insufficient simulation data');

  return {
    simulations,
    statistics: statisticsOf(simulations),
    confidenceIntervals: confidenceIntervalsOf(simulations, confidenceLevel),
    probabilities: probabilitiesOf(simulations),
    worstCase,
    bestCase,
    medianCase,
  };
};
