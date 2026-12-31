import { createWriteStream, type WriteStream } from 'fs';
import type { LogLevel, OutputConfig } from './types';

const DEFAULT_CONFIG: OutputConfig = {
  logLevel: 'summary',
  outputFile: '',
  maxConsoleLines: 1000,
};

const CLOCK_IN_ISO_DATE = { START: 11, END: 19 } as const;

export class SafeLogger {
  private readonly config: OutputConfig;
  private lineCount = 0;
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

  startRun(config: { totalCombinations: number; symbol: string; period: string }): void {
    this.log(`Starting optimization: ${config.totalCombinations} combinations`, 'summary');
    this.log(`Symbol: ${config.symbol} | Period: ${config.period}`, 'summary');
    this.lineCount = 2;
    this.truncated = false;
  }

  close(): void {
    this.fileStream?.end();
    this.fileStream = null;
  }
}

export const createSafeLogger = (config: Partial<OutputConfig> = {}): SafeLogger => new SafeLogger(config);
