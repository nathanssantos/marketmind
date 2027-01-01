import { existsSync, readFileSync, writeFileSync } from 'fs';
import { log } from './output.js';

interface CompletedTasks {
  completed: string[];
}

export interface ResumableProgress<Data extends CompletedTasks> {
  data: Data;
  completedCount: number;
  isCompleted: (taskKey: string) => boolean;
  complete: (taskKey: string) => void;
  save: () => void;
}

const INFINITY_AS_TEXT = 'Infinity';
const keepInfinity = (_key: string, value: unknown): unknown => (value === Infinity ? INFINITY_AS_TEXT : value);
const reviveInfinity = (_key: string, value: unknown): unknown => (value === INFINITY_AS_TEXT ? Infinity : value);

const SHUTDOWN_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

export const registerProgressFile = <Data extends CompletedTasks>(filePath: string, emptyData: Data): (() => ResumableProgress<Data>) => {
  let progress: ResumableProgress<Data> | null = null;

  for (const signal of SHUTDOWN_SIGNALS) {
    process.on(signal, () => {
      log(`\n[${signal}] Saving progress and shutting down...`);
      if (progress) {
        progress.save();
        log('  Progress saved. Resume by re-running the script.');
      }
      process.exit(0);
    });
  }

  return () => {
    const data = existsSync(filePath) ? (JSON.parse(readFileSync(filePath, 'utf-8'), reviveInfinity) as Data) : emptyData;
    const completed = new Set(data.completed);
    progress = {
      data,
      completedCount: completed.size,
      isCompleted: (taskKey) => completed.has(taskKey),
      complete: (taskKey) => {
        completed.add(taskKey);
        data.completed.push(taskKey);
      },
      save: () => writeFileSync(filePath, JSON.stringify(data, keepInfinity, 2)),
    };
    return progress;
  };
};
