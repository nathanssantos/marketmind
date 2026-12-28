import pino from 'pino';
import type { ConsoleLog, LogRecord } from './console-log';
import type { DailyLogFile } from './daily-log-file';
import { redactText } from './sanitize';

interface LogDestinationOptions {
  file: Pick<DailyLogFile, 'write'>;
  console: Pick<ConsoleLog, 'print'>;
  consoleLevel: string;
}

const levelValue = (level: string): number => pino.levels.values[level] ?? Number.POSITIVE_INFINITY;

export const createLogDestination = ({ file, console, consoleLevel }: LogDestinationOptions): pino.DestinationStream => ({
  write(line: string): void {
    const safeLine = redactText(line);
    file.write(safeLine);
    const record = JSON.parse(safeLine) as LogRecord;
    if (levelValue(record.level) >= levelValue(consoleLevel)) console.print(record);
  },
});
