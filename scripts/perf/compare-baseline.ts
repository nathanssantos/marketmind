#!/usr/bin/env tsx
import { BASELINE_PATH, METRICS, type Metric, readLastRun, readResults } from './results';

const REGRESSION_THRESHOLD = 0.1;
const WARNING_THRESHOLD = REGRESSION_THRESHOLD / 2;

type Status = 'OK' | 'WARN' | 'FAIL';

const relativeChange = (current: number, baseline: number): number => (baseline === 0 ? 0 : (current - baseline) / baseline);

const statusOf = (metric: Metric, change: number): Status => {
  const regression = metric === 'fps' ? -change : change;
  if (regression > REGRESSION_THRESHOLD) return 'FAIL';
  return regression > WARNING_THRESHOLD ? 'WARN' : 'OK';
};

const baseline = readResults(BASELINE_PATH);

const rows = [...readLastRun()].flatMap(([test, current]) =>
  METRICS.map((metric) => {
    const reference = baseline.get(test)?.[metric] ?? current[metric];
    const change = relativeChange(current[metric], reference);
    return {
      test,
      metric,
      baseline: reference.toFixed(2),
      current: current[metric].toFixed(2),
      change: `${(change * 100).toFixed(1)}%`,
      status: statusOf(metric, change),
    };
  }),
);

console.table(rows);

if (rows.some(({ status }) => status === 'FAIL')) {
  console.error(`Regression: at least one metric got worse by more than ${REGRESSION_THRESHOLD * 100}%.`);
  process.exitCode = 1;
}
