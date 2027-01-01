import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { OUTPUT_DIR } from '../../../src/utils/runtime-dirs.js';
import { fmt, log, pct } from './output.js';
import type { Performance, PerformanceByDirection } from './performance.js';

export const reportDirectory = (name: string): string => process.env['OUTPUT_DIR'] || resolve(OUTPUT_DIR, name);

export const rule = (width: number): string => '-'.repeat(width);
export const doubleRule = (width: number): string => '='.repeat(width);

export const heading = (title: string, width: number): string[] => [doubleRule(width), title, doubleRule(width)];

export const tableRow = (...cells: string[]): string => cells.join(' | ');
export const pctCell = (value: number, width = 10): string => pct(value).padStart(width);
export const numberCell = (value: number, width = 6): string => fmt(value).padStart(width);
export const shareCell = (value: number, width = 5): string => `${fmt(value).padStart(width)}%`;
export const countCell = (value: number, width = 6): string => value.toString().padStart(width);
export const rankCell = (index: number): string => countCell(index + 1, 4);

const toText = (lines: string[]): string => lines.map((line) => `${line}\n`).join('');

const writeReport = (directory: string, fileName: string, content: string): void => {
  writeFileSync(`${directory}/${fileName}`, content);
  log(`  Wrote ${fileName}`);
};

export const writeText = (directory: string, fileName: string, lines: string[]): void => writeReport(directory, fileName, toText(lines));

export const writeCsv = (directory: string, fileName: string, rows: (string | number)[][]): void =>
  writeReport(directory, fileName, toText(rows.map((row) => row.join(','))));

export const writeJson = (directory: string, fileName: string, content: unknown): void =>
  writeReport(directory, fileName, JSON.stringify(content, null, 2));

export const performanceCsvCells = (row: Performance): (string | number)[] => [
  row.totalTrades,
  fmt(row.winRate),
  fmt(row.totalPnlPercent),
  fmt(row.profitFactor),
  fmt(row.maxDrawdownPercent),
  fmt(row.sharpeRatio),
];

export const directionCsvCells = ({ long, short }: PerformanceByDirection): (string | number)[] =>
  [long, short].flatMap(({ trades, winRate, pnlPercent }) => [trades, fmt(winRate), fmt(pnlPercent)]);
