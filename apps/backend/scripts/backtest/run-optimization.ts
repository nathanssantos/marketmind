import './shared/environment.js';
import { mkdirSync } from 'fs';
import { ACTIVE_STRATEGIES, OUTPUT_DIRECTORY, PRODUCTION_BASE, QUICK_MODE, SYMBOLS, TIMEFRAMES } from './optimization/plan.js';
import { writeOptimizationReports } from './optimization/reports.js';
import { analyzeStage1 } from './optimization/stage1-analysis.js';
import { runStage1 } from './optimization/stage1-sweep.js';
import { runStage2 } from './optimization/stage2-combinations.js';
import { runStage3 } from './optimization/stage3-trailing-stop.js';
import type { OptimizationData } from './optimization/types.js';
import { everyValidationConfigTrades } from './optimization/validation.js';
import { log, logTitle } from './shared/output.js';
import { registerProgressFile } from './shared/resumable-progress.js';
import { runScript } from './shared/run-script.js';

const openProgress = registerProgressFile<OptimizationData>(`${OUTPUT_DIRECTORY}/progress-${QUICK_MODE ? 'quick' : 'full'}.json`, {
  completed: [],
  stage1Results: [],
  stage2Results: [],
  stage3Results: [],
  baselineResults: [],
});

const logPlan = (): void => {
  logTitle(`PRODUCTION-PARITY FULL CONFIG OPTIMIZATION${QUICK_MODE ? ' (QUICK MODE)' : ''}`);
  log(`Mode: ${QUICK_MODE ? 'QUICK (validation only)' : 'FULL'}`);
  log(`Symbols: ${SYMBOLS.join(', ')}`);
  log(`Timeframes: ${TIMEFRAMES.join(', ')}`);
  log(`Strategies: ${ACTIVE_STRATEGIES.length} (portfolio mode)`);
  log(`Output: ${OUTPUT_DIRECTORY}`);
  log(`Production defaults: FibL=${PRODUCTION_BASE.fibonacciTargetLevelLong} FibS=${PRODUCTION_BASE.fibonacciTargetLevelShort} EntryL=${PRODUCTION_BASE.maxFibonacciEntryProgressPercentLong}% EntryS=${PRODUCTION_BASE.maxFibonacciEntryProgressPercentShort}% RRL=${PRODUCTION_BASE.minRiskRewardRatioLong} RRS=${PRODUCTION_BASE.minRiskRewardRatioShort}`);
};

const main = async (): Promise<void> => {
  logPlan();
  mkdirSync(OUTPUT_DIRECTORY, { recursive: true });

  if (!(await everyValidationConfigTrades())) {
    log('\nABORTED: Validation failed');
    process.exit(1);
  }

  const progress = openProgress();
  await runStage1(progress);
  const analysis = analyzeStage1(progress.data);
  await runStage2(analysis, progress);

  if (QUICK_MODE) log('\n[QUICK MODE] Skipping Stage 3 (trailing stop optimization)');
  else await runStage3(analysis, progress);

  writeOptimizationReports({ ...progress.data, stage3Results: QUICK_MODE ? [] : progress.data.stage3Results }, analysis);
};

await runScript(main);
