import fs from 'fs/promises';
import path from 'path';
import type { BacktestConfig, BacktestMetrics, BacktestResult } from '@marketmind/types';

interface SavedRun {
  timestamp: string;
  strategy: string;
  symbol: string;
  interval: string;
  period: {
    start: string;
    end: string;
  };
}

export interface SavedBacktestResult extends SavedRun {
  type: 'validation' | 'optimization';
  config: BacktestConfig;
  result: BacktestResult;
  metrics: BacktestMetrics;
  params?: Record<string, unknown>;
}

export interface OptimizationSummary extends SavedRun {
  type: 'optimization';
  totalCombinations: number;
  successfulRuns: number;
  topResults: {
    params: Record<string, unknown>;
    metrics: BacktestMetrics;
  }[];
  statistics: {
    average: {
      winRate: number;
      totalPnlPercent: number;
      profitFactor: number;
      sharpeRatio: number;
    };
  };
}

export type SavedResult = SavedBacktestResult | OptimizationSummary;

interface ComparedRun {
  strategy: string;
  symbol: string;
  interval: string;
  period: string;
}

export interface ComparedValidation extends ComparedRun {
  type: 'validation';
  trades: number;
  winRate: number;
  profitFactor: number;
  totalPnl: number;
  maxDrawdown: number;
  sharpeRatio: number;
}

export interface ComparedOptimization extends ComparedRun {
  type: 'optimization';
  combinations: number;
  bestWinRate: number;
  bestProfitFactor: number;
  bestPnl: number;
  avgWinRate: number;
  avgPnl: number;
}

const DEFAULT_RESULTS_DIR = '/Users/nathan/Documents/dev/marketmind/apps/backend/results';

const isOptimization = (result: SavedResult): result is OptimizationSummary => result.type !== 'validation';

const csvOf = (rows: (string | number)[][]): string => rows.map((row) => `${row.join(',')}\n`).join('');

const sideOf = ({ side, type }: { side?: string; type?: string }): string => side ?? type ?? 'UNKNOWN';

const percent = (value: number): string => `${value.toFixed(2)}%`;

export class ResultManager {
  constructor(private readonly baseDir = DEFAULT_RESULTS_DIR) {}

  async saveValidation(
    strategy: string,
    symbol: string,
    interval: string,
    config: BacktestConfig,
    result: BacktestResult,
  ): Promise<string> {
    const saved: SavedBacktestResult = {
      timestamp: new Date().toISOString(),
      type: 'validation',
      strategy,
      symbol,
      interval,
      period: { start: config.startDate, end: config.endDate },
      config,
      result,
      metrics: result.metrics,
    };
    return this.write('validations', `${strategy}_${symbol}_${interval}`, saved);
  }

  async saveOptimization(
    strategy: string,
    symbol: string,
    interval: string,
    config: BacktestConfig,
    results: OptimizationSummary['topResults'],
    statistics: OptimizationSummary['statistics'],
  ): Promise<string> {
    const summary: OptimizationSummary = {
      timestamp: new Date().toISOString(),
      type: 'optimization',
      strategy,
      symbol,
      interval,
      period: { start: config.startDate, end: config.endDate },
      totalCombinations: results.length,
      successfulRuns: results.length,
      topResults: results.slice(0, 10),
      statistics,
    };
    return this.write('optimizations', `${strategy}_${symbol}_${interval}`, summary);
  }

  async load(filepath: string): Promise<SavedResult> {
    return JSON.parse(await fs.readFile(filepath, 'utf-8')) as SavedResult;
  }

  async exportToCSV({ result, metrics, config }: SavedBacktestResult, outputPath: string): Promise<void> {
    const trades = result.trades.map((trade, index) => [
      index + 1,
      sideOf(trade),
      trade.entryTime,
      trade.entryPrice.toFixed(2),
      trade.exitTime ?? '',
      trade.exitPrice?.toFixed(2) ?? '',
      trade.exitReason ?? '',
      (trade.pnl ?? 0).toFixed(2),
      (trade.pnlPercent ?? 0).toFixed(2),
      trade.commission.toFixed(4),
      (trade.netPnl ?? 0).toFixed(2),
      '',
    ]);

    await fs.writeFile(outputPath, csvOf([
      ['Trade', 'Type', 'Entry Date', 'Entry Price', 'Exit Date', 'Exit Price', 'Reason', 'PnL ($)', 'PnL (%)', 'Commission', 'Net PnL', 'Equity'],
      ...trades,
      [],
      ['Summary'],
      ['Total Trades', metrics.totalTrades],
      ['Win Rate', percent(metrics.winRate)],
      ['Profit Factor', metrics.profitFactor.toFixed(2)],
      ['Total PnL', percent(metrics.totalPnlPercent)],
      ['Max Drawdown', percent(metrics.maxDrawdownPercent)],
      ['Sharpe Ratio', (metrics.sharpeRatio ?? 0).toFixed(2)],
      ['Final Equity', (config.initialCapital + metrics.totalPnl).toFixed(2)],
    ]), 'utf-8');
  }

  async exportOptimizationToCSV({ topResults, totalCombinations, statistics: { average } }: OptimizationSummary, outputPath: string): Promise<void> {
    const rankedResults = topResults.map(({ params, metrics }, index) => [
      index + 1,
      ...Object.values(params).map(String),
      metrics.totalTrades,
      metrics.winRate.toFixed(2),
      metrics.profitFactor.toFixed(2),
      metrics.totalPnlPercent.toFixed(2),
      metrics.maxDrawdownPercent.toFixed(2),
      (metrics.sharpeRatio ?? 0).toFixed(2),
    ]);

    await fs.writeFile(outputPath, csvOf([
      ['Rank', ...Object.keys(topResults[0]?.params ?? {}), 'Trades', 'Win Rate (%)', 'Profit Factor', 'Total PnL (%)', 'Max DD (%)', 'Sharpe Ratio'],
      ...rankedResults,
      [],
      ['Statistics'],
      ['Total Combinations', totalCombinations],
      ['Average Win Rate', percent(average.winRate)],
      ['Average PnL', percent(average.totalPnlPercent)],
      ['Average Profit Factor', average.profitFactor.toFixed(2)],
      ['Average Sharpe', average.sharpeRatio.toFixed(2)],
    ]), 'utf-8');
  }

  async saveWalkForward(strategy: string, symbol: string, interval: string, result: unknown): Promise<string> {
    return this.writeInOwnDirectory('walkforward', `${strategy}_${symbol}_${interval}_wf`, result);
  }

  async saveMonteCarlo(strategy: string, symbol: string, interval: string, result: unknown): Promise<string> {
    return this.writeInOwnDirectory('montecarlo', `${strategy}_${symbol}_${interval}_mc`, result);
  }

  async saveSensitivity(strategy: string, symbol: string, interval: string, result: unknown): Promise<string> {
    return this.writeInOwnDirectory('sensitivity', `${strategy}_${symbol}_${interval}_sensitivity`, result);
  }

  compareResults(results: SavedResult[]): (ComparedValidation | ComparedOptimization)[] {
    return results.map((saved) => {
      const { strategy, symbol, interval } = saved;
      const run: ComparedRun = { strategy, symbol, interval, period: `${saved.period.start} → ${saved.period.end}` };
      if (isOptimization(saved)) {
        const best = saved.topResults[0]?.metrics;
        const { average } = saved.statistics;
        return {
          ...run,
          type: 'optimization',
          combinations: saved.totalCombinations,
          bestWinRate: best?.winRate ?? 0,
          bestProfitFactor: best?.profitFactor ?? 0,
          bestPnl: best?.totalPnlPercent ?? 0,
          avgWinRate: average.winRate,
          avgPnl: average.totalPnlPercent,
        };
      }

      const { metrics } = saved;
      return {
        ...run,
        type: 'validation',
        trades: metrics.totalTrades,
        winRate: metrics.winRate,
        profitFactor: metrics.profitFactor,
        totalPnl: metrics.totalPnlPercent,
        maxDrawdown: metrics.maxDrawdownPercent,
        sharpeRatio: metrics.sharpeRatio ?? 0,
      };
    });
  }

  private async writeInOwnDirectory(directory: string, name: string, content: unknown): Promise<string> {
    await fs.mkdir(path.join(this.baseDir, directory), { recursive: true });
    return this.write(directory, name, content);
  }

  private async write(directory: string, name: string, content: unknown): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filepath = path.join(this.baseDir, directory, `${name}_${timestamp}.json`);
    await fs.writeFile(filepath, JSON.stringify(content, null, 2), 'utf-8');
    return filepath;
  }
}
