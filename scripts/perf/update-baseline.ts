#!/usr/bin/env tsx
import { writeFileSync } from 'node:fs';
import { BASELINE_PATH, readLastRun } from './results';

const generatedAt = new Date().toISOString();
const baseline = Object.fromEntries([...readLastRun()].map(([test, result]) => [test, { ...result, generatedAt }]));

writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
console.log(`Baseline updated at ${BASELINE_PATH}`);
console.table(baseline, ['fps', 'p95FrameMs', 'renderRate']);
