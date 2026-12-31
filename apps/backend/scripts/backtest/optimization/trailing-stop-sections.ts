import { fmt } from '../shared/output.js';
import { averageOf, averagePerformanceOf, averagePnlByDirectionOf, byBestAveragePnl } from '../shared/performance.js';
import { numberCell, pctCell, rankCell, rule, shareCell, tableRow } from '../shared/report.js';
import { summaryHeading } from './summary-sections.js';
import type { TrailingStopResultRow } from './types.js';

const CONFIG_TITLE_RULE_WIDTH = 180;
const CONFIG_HEADER_RULE_WIDTH = 170;
const CONFIG_TABLE_ROWS = 30;
const BREAKDOWN_RULE_WIDTH = 80;
const OFFSET_DECIMALS = 3;

const stopSettingsOf = ({ activationLong, activationShort, distanceLong, distanceShort, stopOffset }: TrailingStopResultRow): string =>
  [activationLong, activationShort, distanceLong, distanceShort, stopOffset].join('-');

const configTableLines = (stage3Results: TrailingStopResultRow[]): string[] => {
  const ranked = [...Map.groupBy(stage3Results, stopSettingsOf).values()]
    .map((rows) => ({ rows, sample: rows[0]!, ...averagePerformanceOf(rows), ...averagePnlByDirectionOf(rows) }))
    .toSorted(byBestAveragePnl);

  return [
    'TRAILING STOP CONFIGS (aggregated across all base configs & symbol-TFs)',
    rule(CONFIG_TITLE_RULE_WIDTH),
    'Rank | Act L % | Act S % | Dist L | Dist S | Offset | Avg PnL %  | WR %   | L PnL %    | S PnL %    | TS Exits | TP Exits | SL Exits',
    rule(CONFIG_HEADER_RULE_WIDTH),
    ...ranked.slice(0, CONFIG_TABLE_ROWS).map(({ rows, sample, avgPnl, avgWinRate, avgLongPnl, avgShortPnl }, index) => tableRow(
      rankCell(index),
      numberCell(sample.activationLong, 7),
      numberCell(sample.activationShort, 7),
      numberCell(sample.distanceLong),
      numberCell(sample.distanceShort),
      fmt(sample.stopOffset, OFFSET_DECIMALS).padStart(6),
      pctCell(avgPnl),
      shareCell(avgWinRate),
      pctCell(avgLongPnl),
      pctCell(avgShortPnl),
      numberCell(averageOf(rows, ({ trailingStopExits }) => trailingStopExits), 8),
      numberCell(averageOf(rows, ({ takeProfitExits }) => takeProfitExits), 8),
      numberCell(averageOf(rows, ({ stopLossExits }) => stopLossExits), 8),
    )),
  ];
};

const settingBreakdownLines = (stage3Results: TrailingStopResultRow[], label: string, settingOf: (row: TrailingStopResultRow) => number): string[] => {
  const ranked = [...Map.groupBy(stage3Results, settingOf)]
    .map(([setting, rows]) => ({ setting, count: rows.length, ...averagePerformanceOf(rows) }))
    .toSorted(byBestAveragePnl);

  return [
    '',
    `  ${label}:`,
    ...ranked.map(({ setting, count, avgPnl, avgWinRate }, index) => {
      const marker = index === 0 ? ' <-- BEST' : '';
      return `    ${String(setting).padStart(8)}: PnL ${pctCell(avgPnl)} | WR ${shareCell(avgWinRate, 6)} | n=${count}${marker}`;
    }),
  ];
};

export const trailingStopLines = (stage3Results: TrailingStopResultRow[]): string[] => {
  if (stage3Results.length === 0) return [];
  return [
    '',
    ...summaryHeading('STAGE 3 - TRAILING STOP OPTIMIZATION'),
    ...configTableLines(stage3Results),
    '',
    'PARAMETER SENSITIVITY BREAKDOWN',
    rule(BREAKDOWN_RULE_WIDTH),
    ...settingBreakdownLines(stage3Results, 'Activation % LONG', ({ activationLong }) => activationLong),
    ...settingBreakdownLines(stage3Results, 'Activation % SHORT', ({ activationShort }) => activationShort),
    ...settingBreakdownLines(stage3Results, 'Distance % LONG', ({ distanceLong }) => distanceLong),
    ...settingBreakdownLines(stage3Results, 'Distance % SHORT', ({ distanceShort }) => distanceShort),
    ...settingBreakdownLines(stage3Results, 'Stop Offset %', ({ stopOffset }) => stopOffset),
  ];
};
