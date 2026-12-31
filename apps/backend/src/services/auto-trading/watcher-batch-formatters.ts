import {
    colorize,
    type BatchResult,
    type ColorName,
    type MaintenanceResult,
    type RotationResult,
    type SetupValidationEntry,
    type ValidationCheck,
    type WatcherResult,
} from '@marketmind/logger';
import { DIRECTION, ICONS, dirDisplay, header, joinParts, section, whenAny } from './watcher-log-pieces';

const STATUS = {
  SUCCESS: 'success',
  ERROR: 'error',
  PENDING: 'pending',
  SKIPPED: 'skipped',
  PARTIAL: 'partial',
  FAILED: 'failed',
  EXECUTED: 'executed',
} as const;

const CHECK_NAME_WIDTH = 20;
const REASONS_SHOWN = 4;
const CLOCK_WITH_MS_IN_ISO = { start: 11, end: 23 };

const plural = (count: number, noun: string): string => `${count} ${noun}${count > 1 ? 's' : ''}`;

const pairOf = ({ symbol, interval }: WatcherResult): string => `${symbol}/${interval}`;

const errorOf = ({ reason, logs }: WatcherResult): string =>
  reason ?? logs.filter((entry) => entry.level === 'error').map((entry) => entry.message).join('; ');

const detailOfCheck = ({ passed, value, expected, reason }: ValidationCheck): string => {
  if (value !== undefined && expected !== undefined) {
    return passed ? colorize(value, 'dim') : `${colorize(value, 'yellow')} (need ${expected})`;
  }
  if (!reason) return '';
  return colorize(reason, passed ? 'dim' : 'yellow');
};

const formatValidationCheck = (check: ValidationCheck): string => {
  const icon = check.passed ? colorize(ICONS.SUCCESS, 'green') : colorize(ICONS.ERROR, 'red');
  return `      ${icon} ${check.name.padEnd(CHECK_NAME_WIDTH)} ${detailOfCheck(check)}`;
};

const withReason = (outcome: string, reason: string | undefined): string => (reason ? `${outcome}: ${reason}` : outcome);

const colorOutcome = (icon: string, text: string, color: ColorName): string => `${colorize(icon, color)} ${colorize(text, color)}`;

const formatOutcome = ({ outcome, outcomeReason, execution }: SetupValidationEntry): string => {
  switch (outcome) {
    case 'executed':
      return colorOutcome(ICONS.SUCCESS, execution ? `EXECUTED qty=${execution.quantity}` : 'EXECUTED', 'green');
    case 'blocked':
      return colorOutcome(ICONS.ERROR, withReason('BLOCKED', outcomeReason), 'red');
    case 'failed':
      return colorOutcome(ICONS.ERROR, withReason('FAILED', outcomeReason), 'red');
    default:
      return colorOutcome(ICONS.PENDING, 'PENDING', 'yellow');
  }
};

const formatSetupValidation = (validation: SetupValidationEntry): string[] => [
  `    ${dirDisplay(validation.direction)} ${colorize(validation.setupType, 'bright')} @ ${validation.entryPrice}`,
  ...validation.checks.map(formatValidationCheck),
  `      └ ${formatOutcome(validation)}`,
];

const formatWatcherLine = (r: WatcherResult): string => {
  const pair = pairOf(r);
  const sym = colorize(pair, 'bright');
  const rotatedTag = r.isRecentlyRotated ? colorize(' R', 'magenta') : '';

  if (r.status === STATUS.ERROR) {
    const error = colorize(`error: ${errorOf(r)}`, 'red');
    return `  ${colorize(ICONS.ERROR, 'red')} ${sym}${rotatedTag} ${error}`;
  }

  const quietPair = `  ${colorize(ICONS.INFO, 'dim')} ${colorize(pair, 'dim')}`;
  if (r.status === STATUS.SKIPPED) {
    const skipped = r.reason ? `skipped (${r.reason})` : 'skipped';
    return `${quietPair} ${colorize(ICONS.SKIP, 'dim')} ${colorize(skipped, 'dim')}`;
  }
  if (r.status === STATUS.PENDING) return `${quietPair} ${colorize('~ pending', 'dim')}`;

  const klines = r.klinesCount ? `${colorize(ICONS.SUCCESS, 'green')} ${r.klinesCount} klines` : '';
  const setupNames = r.setupsDetected.map(({ type, direction }) => `${type}(${direction[0]})`).join(', ');
  const setups = r.setupsDetected.length > 0 ? colorize(setupNames, 'magenta') : colorize('no setups', 'dim');
  const trades = whenAny(r.tradesExecuted, plural(r.tradesExecuted, 'trade'), 'green');
  const time = colorize(`${r.durationMs}ms`, 'dim');

  return `  ${colorize(ICONS.ACTION, 'dim')} ${sym}${rotatedTag} ${joinParts([klines, setups, trades, time])}`;
};

const mostCommonReasons = (batch: BatchResult): string => {
  const reasonCounts = new Map<string, number>();
  const count = (reason: string): void => {
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  };

  for (const { reason } of batch.watcherResults.flatMap((r) => r.rejections)) count(reason.split(':')[0]?.trim() ?? reason);
  for (const { filterName } of batch.watcherResults.flatMap((r) => r.filterChecks.filter((f) => !f.passed))) count(filterName);

  return Array.from(reasonCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, REASONS_SHOWN)
    .map(([reason, times]) => `${times}x ${reason}`)
    .join(', ');
};

const formatRejections = (batch: BatchResult): string => {
  const totalRejected = batch.totalRejections + batch.totalFilterBlocks;
  if (totalRejected <= 0) return '';
  const reasons = mostCommonReasons(batch);
  return colorize(`${ICONS.WARNING} ${totalRejected} rejected`, 'yellow') + (reasons ? colorize(` (${reasons})`, 'dim') : '');
};

const formatDetectedSetups = ({ symbol, setupsDetected }: WatcherResult): string[] =>
  setupsDetected.map((setup) => {
    const details = joinParts([`entry=${setup.entryPrice}`, `sl=${setup.stopLoss}`, `tp=${setup.takeProfit}`, `rr=${setup.riskReward}`, `${setup.confidence}%`]);
    const direction = colorize(setup.direction, setup.direction === DIRECTION.LONG ? 'green' : 'red');
    return `    ${colorize(symbol, 'bright')} ${setup.type} ${direction} ${details}`;
  });

const formatError = (result: WatcherResult): string =>
  `    ${colorize(ICONS.ERROR, 'red')} ${pairOf(result)} ${colorize(errorOf(result), 'red')}`;

const formatAnalysis = ({ symbol, interval, marketType, setupValidations }: WatcherResult): string[] => [
  `    ${colorize(symbol, 'bright')}/${interval} (${marketType})`,
  ...setupValidations.flatMap(formatSetupValidation),
];

const TRADE_STATUS_COLORS: Partial<Record<string, ColorName>> = { [STATUS.EXECUTED]: 'green', [STATUS.PENDING]: 'yellow' };

const formatTrades = ({ symbol, tradeExecutions }: WatcherResult): string[] =>
  tradeExecutions.map((trade) => {
    const details = joinParts([
      `entry=${trade.entryPrice}`,
      `qty=${trade.quantity}`,
      trade.stopLoss ? `sl=${trade.stopLoss}` : '',
      trade.takeProfit ? `tp=${trade.takeProfit}` : '',
      trade.orderType,
      colorize(trade.status, TRADE_STATUS_COLORS[trade.status] ?? 'red'),
    ]);
    return `    ${colorize(symbol, 'bright')} ${trade.setupType} ${dirDisplay(trade.direction)} ${details}`;
  });

export const formatBatchResults = (batch: BatchResult): string => {
  const { watcherResults: results } = batch;
  const durationMs = batch.endTime.getTime() - batch.startTime.getTime();

  const summary = joinParts([
    `${batch.totalWatchers} watchers`,
    colorize(`${ICONS.SUCCESS} ${batch.successCount}`, 'green'),
    whenAny(batch.skippedCount, `${ICONS.SKIP} ${batch.skippedCount} skipped`, 'dim'),
    whenAny(batch.errorCount, `${ICONS.ERROR} ${batch.errorCount}`, 'red'),
  ]);
  const details = [
    whenAny(batch.totalSetupsDetected, `${batch.totalSetupsDetected} setups`, 'magenta'),
    whenAny(batch.totalTradesExecuted, plural(batch.totalTradesExecuted, 'trade'), 'green'),
    formatRejections(batch),
  ].filter(Boolean);

  return [
    '',
    header(`cycle #${batch.batchId}`, batch.startTime, durationMs),
    `  ${summary}`,
    ...(details.length > 0 ? [`  ${joinParts(details)}`] : []),
    ...(results.length > 0 ? ['', ...results.map(formatWatcherLine)] : []),
    ...section('  > setups detected', 'magenta', results.flatMap(formatDetectedSetups)),
    ...section(`  ${ICONS.ERROR} errors`, 'red', results.filter((r) => r.status === STATUS.ERROR).map(formatError)),
    ...section('  > setup analysis', 'cyan', results.filter((r) => r.setupValidations.length > 0).flatMap(formatAnalysis)),
    ...section(`  ${ICONS.ACTION} trade executions`, 'green', results.flatMap(formatTrades)),
    '',
  ].join('\n');
};

const LOG_LEVEL_COLORS: Partial<Record<string, ColorName>> = { error: 'red', warn: 'yellow' };

export const formatDetailedLogs = (results: WatcherResult[]): string => {
  const lines: string[] = [];

  for (const result of results) {
    if (result.logs.length === 0) continue;

    lines.push('');
    lines.push(colorize(`  [${result.symbol}/${result.interval}/${result.marketType}]`, 'cyan'));

    for (const log of result.logs) {
      const time = log.timestamp.toISOString().slice(CLOCK_WITH_MS_IN_ISO.start, CLOCK_WITH_MS_IN_ISO.end);
      const levelColor = LOG_LEVEL_COLORS[log.level] ?? 'dim';
      const dataStr = log.data ? colorize(` ${JSON.stringify(log.data)}`, 'dim') : '';
      lines.push(`    ${colorize(time, 'gray')} ${log.emoji} ${colorize(log.message, levelColor)}${dataStr}`);
    }
  }

  return lines.join('\n');
};

const countOrZero = (count: number, noun: string, color: ColorName): string =>
  colorize(`${count > 0 ? count : 0} ${noun}`, count > 0 ? color : 'dim');

type GapFill = MaintenanceResult['gapFills'][number];
type CorruptionFix = MaintenanceResult['corruptionFixes'][number];

const iconOfFill = (status: string): string => {
  if (status === STATUS.SUCCESS) return colorize(ICONS.SUCCESS, 'green');
  return status === STATUS.PARTIAL ? colorize(ICONS.WARNING, 'yellow') : colorize(ICONS.ERROR, 'red');
};

const pluralUnlessOne = (count: number, noun: string): string => `${count} ${noun}${count !== 1 ? 's' : ''}`;

const formatGapFill = ({ symbol, interval, gapsFound, candlesFilled, status }: GapFill): string =>
  `    ${colorize(ICONS.ACTION, 'dim')} ${colorize(symbol, 'bright')}/${interval} ${pluralUnlessOne(gapsFound, 'gap')} · ${pluralUnlessOne(candlesFilled, 'candle')} filled ${iconOfFill(status)}`;

const formatCorruptionFix = ({ symbol, interval, corruptedFound, fixed, status }: CorruptionFix): string => {
  const icon = status === STATUS.SUCCESS ? colorize(ICONS.SUCCESS, 'green') : colorize(ICONS.ERROR, 'red');
  return `    ${colorize(ICONS.ACTION, 'dim')} ${colorize(symbol, 'bright')}/${interval} ${corruptedFound} found · ${fixed} fixed ${icon}`;
};

const formatGapError = ({ symbol, interval, reason }: GapFill): string =>
  `    ${colorize(ICONS.ERROR, 'red')} ${symbol}/${interval} ${colorize(reason ?? 'Unknown error', 'red')}`;

export const formatMaintenanceResults = (result: MaintenanceResult): string => {
  const durationMs = result.endTime.getTime() - result.startTime.getTime();
  const title = result.type === 'startup' ? 'startup maintenance' : 'periodic maintenance';
  const summary = joinParts([
    `${result.pairsChecked} pairs`,
    countOrZero(result.totalGapsFound, 'gaps', 'yellow'),
    countOrZero(result.totalCandlesFilled, 'filled', 'green'),
    countOrZero(result.totalCorruptedFixed, 'fixed', 'blue'),
  ]);

  return [
    '',
    header(title, result.startTime, durationMs),
    `  ${summary}`,
    ...section('  > gap fills', 'yellow', result.gapFills.filter((g) => g.gapsFound > 0 || g.candlesFilled > 0).map(formatGapFill)),
    ...section('  > corruption fixes', 'blue', result.corruptionFixes.filter((c) => c.corruptedFound > 0).map(formatCorruptionFix)),
    ...section(`  ${ICONS.ERROR} errors`, 'red', result.gapFills.filter((g) => g.status === STATUS.ERROR).map(formatGapError)),
    '',
  ].join('\n');
};

const formatAddedSymbol = (symbol: string, validations: RotationResult['klineValidations']): string => {
  const validation = validations.find((v) => v.symbol === symbol);
  const wasRepaired = validation && (validation.gapsFilled > 0 || validation.corruptedFixed > 0);
  const status = wasRepaired
    ? colorize(`validated (gaps: ${validation.gapsFilled}, fixed: ${validation.corruptedFixed})`, 'cyan')
    : colorize('ready', 'green');
  return `  ${colorize('+ ', 'green')}${colorize(symbol, 'bright')} added · ${status}`;
};

const formatRemovedSymbol = (symbol: string): string => `  ${colorize('- ', 'red')}${colorize(symbol, 'bright')} removed`;

const formatSkipped = (why: string, symbols: string[]): string[] => {
  const skipped = `${ICONS.SKIP} skipped (${why}): ${symbols.join(', ')}`;
  return symbols.length > 0 ? [`  ${colorize(skipped, 'dim')}`] : [];
};

const rotationHeader = (result: RotationResult): string =>
  header('symbol rotation', result.startTime, result.endTime.getTime() - result.startTime.getTime());

const rotationTarget = (result: RotationResult): string[] => [
  colorize(result.marketType || 'futures', 'cyan'),
  colorize(result.interval, 'dim'),
  `target ${result.targetCount}`,
];

export const formatRotationResults = (result: RotationResult): string => {
  const { added, removed, skippedInsufficientKlines: noData, skippedInsufficientCapital: lowCapital } = result;
  const changes = [
    ...added.map((symbol) => formatAddedSymbol(symbol, result.klineValidations)),
    ...removed.map(formatRemovedSymbol),
  ];
  const target = joinParts([...rotationTarget(result), countOrZero(result.slotsAvailable, 'slots', 'green')]);
  const summary = joinParts([
    colorize(`${result.kept} kept`, 'cyan'),
    colorize(`${added.length} added`, 'green'),
    colorize(`${removed.length} removed`, 'red'),
    whenAny(noData.length, `${noData.length} insufficient data`, 'dim'),
    whenAny(lowCapital.length, `${lowCapital.length} low capital`, 'dim'),
  ]);

  return [
    '',
    rotationHeader(result),
    `  ${target}`,
    ...(changes.length > 0 ? ['', ...changes] : []),
    `  ${summary}`,
    ...formatSkipped('no data', noData),
    ...formatSkipped('capital < minNotional', lowCapital),
    '',
  ].join('\n');
};

export const formatRotationNoChanges = (result: RotationResult): string => {
  const { skippedInsufficientKlines: noData, skippedInsufficientCapital: lowCapital } = result;
  const summary = joinParts([
    colorize(`${ICONS.SUCCESS} no changes`, 'green'),
    colorize(`${result.kept} symbols`, 'cyan'),
    whenAny(noData.length, `${noData.length} no data`, 'dim'),
    whenAny(lowCapital.length, `${lowCapital.length} low capital`, 'dim'),
  ]);
  return ['', rotationHeader(result), `  ${joinParts(rotationTarget(result))}`, `  ${summary}`, ''].join('\n');
};
