import { createWriteStream, type WriteStream } from 'fs';
import { TIME_MS } from '../../../constants';
import type { BacktestProgress, LogLevel, OutputConfig } from './types';

const DEFAULT_CONFIG: OutputConfig = {
  logLevel: 'summary',
  progressIntervalPercent: 5,
  progressIntervalSeconds: 30,
  outputFile: '',
  maxConsoleLines: 1000,
};

const CLOCK_IN_ISO_DATE = { START: 11, END: 19 } as const;
const COMBINATION_COUNT_WIDTH = 5;

const formatDuration = (ms: number): string => {
  const hours = Math.floor(ms / TIME_MS.HOUR);
  const minutes = Math.floor((ms % TIME_MS.HOUR) / TIME_MS.MINUTE);
  const seconds = Math.floor((ms % TIME_MS.MINUTE) / TIME_MS.SECOND);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

const withSign = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;

export class SafeLogger {
  private readonly config: OutputConfig;
  private lineCount = 0;
  private lastProgressTime = 0;
  private lastProgressPercent = 0;
  private fileStream: WriteStream | null = null;
  private truncated = false;

  constructor(config: Partial<OutputConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    if (this.config.outputFile) {
      this.fileStream = createWriteStream(this.config.outputFile, { flags: 'w' });
    }
  }

  private formatTimestamp(): string {
    return new Date().toISOString().slice(CLOCK_IN_ISO_DATE.START, CLOCK_IN_ISO_DATE.END);
  }

  private shouldLog(level: LogLevel): boolean {
    if (this.config.logLevel === 'silent') return false;
    if (this.config.logLevel === 'summary' && level === 'verbose') return false;
    return true;
  }

  private writeToConsole(message: string): void {
    if (this.truncated) return;

    if (this.lineCount >= this.config.maxConsoleLines) {
      console.log('... [output truncated, see file for full results]');
      this.truncated = true;
      return;
    }

    console.log(message);
    this.lineCount++;
  }

  private writeToFile(message: string): void {
    this.fileStream?.write(`${message}\n`);
  }

  log(message: string, level: LogLevel = 'summary'): void {
    const formatted = `[${this.formatTimestamp()}] ${message}`;

    this.writeToFile(formatted);

    if (this.shouldLog(level)) {
      this.writeToConsole(formatted);
    }
  }

  info(message: string): void {
    this.log(message, 'summary');
  }

  verbose(message: string): void {
    this.log(message, 'verbose');
  }

  error(message: string): void {
    const formatted = `[${this.formatTimestamp()}] ERROR: ${message}`;
    this.writeToFile(formatted);
    console.error(formatted);
  }

  progress(progress: BacktestProgress): void {
    const now = Date.now();
    const percentDiff = progress.percentComplete - this.lastProgressPercent;
    const timeDiff = (now - this.lastProgressTime) / 1000;

    const shouldReport =
      percentDiff >= this.config.progressIntervalPercent ||
      timeDiff >= this.config.progressIntervalSeconds ||
      progress.percentComplete === 100 ||
      this.lastProgressTime === 0;

    if (!shouldReport) return;

    this.lastProgressTime = now;
    this.lastProgressPercent = progress.percentComplete;

    const eta = progress.estimatedRemainingMs > 0
      ? formatDuration(progress.estimatedRemainingMs)
      : '--';

    const message = [
      `Progress: ${progress.percentComplete.toFixed(0).padStart(3)}%`,
      `(${progress.currentCombination.toString().padStart(COMBINATION_COUNT_WIDTH)}/${progress.totalCombinations})`,
      `| ETA: ${eta}`,
      `| Best PnL: ${withSign(progress.bestPnlSoFar)}`,
    ].join(' ');

    this.log(message, 'summary');
  }

  summary(results: {
    totalCombinations: number;
    elapsedMs: number;
    top3: { pnl: number; sharpe: number; maxDrawdown: number; score: number }[];
    outputFile?: string;
  }): void {
    const duration = formatDuration(results.elapsedMs);

    this.log(`Completed: ${results.totalCombinations} combinations | Total time: ${duration}`, 'summary');

    if (results.outputFile) {
      this.log(`Results saved to: ${results.outputFile}`, 'summary');
    }

    if (results.top3.length > 0) {
      this.log('Top 3 by composite score:', 'summary');
      results.top3.forEach((r, i) => {
        this.log(
          `  ${i + 1}. PnL: ${withSign(r.pnl)} | Sharpe: ${r.sharpe.toFixed(2)} | DD: ${r.maxDrawdown.toFixed(1)}% | Score: ${r.score.toFixed(3)}`,
          'summary'
        );
      });
    }
  }

  startRun(config: { totalCombinations: number; symbol: string; period: string }): void {
    this.log(`Starting optimization: ${config.totalCombinations} combinations`, 'summary');
    this.log(`Symbol: ${config.symbol} | Period: ${config.period}`, 'summary');
    this.lineCount = 2;
    this.truncated = false;
    this.lastProgressTime = 0;
    this.lastProgressPercent = 0;
  }

  close(): void {
    this.fileStream?.end();
    this.fileStream = null;
  }
}

export const createSafeLogger = (config: Partial<OutputConfig> = {}): SafeLogger => new SafeLogger(config);
