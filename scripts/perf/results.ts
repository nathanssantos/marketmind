import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PERF_DIR = path.resolve(import.meta.dirname, '../../apps/electron/e2e/perf');

export const BASELINE_PATH = path.join(PERF_DIR, 'baseline.json');
export const LAST_RUN_PATH = path.join(PERF_DIR, 'last-run.json');

export const METRICS = ['fps', 'p95FrameMs', 'renderRate'] as const;
export type Metric = (typeof METRICS)[number];
export type PerfResult = Record<Metric, number> & Record<string, unknown>;

const isPerfResult = (entry: unknown): entry is PerfResult =>
  typeof entry === 'object' && entry !== null && METRICS.every((metric) => typeof Reflect.get(entry, metric) === 'number');

export const readResults = (file: string): Map<string, PerfResult> => {
  if (!existsSync(file)) return new Map();
  const entries = Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>);
  return new Map(entries.filter((entry): entry is [string, PerfResult] => isPerfResult(entry[1])));
};

export const readLastRun = (): Map<string, PerfResult> => {
  const lastRun = readResults(LAST_RUN_PATH);
  if (lastRun.size > 0) return lastRun;
  console.error(`No results at ${LAST_RUN_PATH}. Run \`pnpm --filter @marketmind/electron test:perf\` first.`);
  process.exit(1);
};
