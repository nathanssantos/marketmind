import type { PositionSide } from '@marketmind/types';
import { roundToDecimals } from '../../utils/formatters';
import type { FuturesAccountUpdate, FuturesOrderUpdate } from './types';

const EVENTS_KEPT_PER_SYMBOL = 20;
const REPORT_DELAY_LIMIT_MS = 1000;

export interface PositionReport {
  transactionTime: number;
  positionAmt: number;
  entryPrice: number;
  change: number | null;
}

export interface TrackedFill {
  readonly key: string;
  readonly transactionTime: number;
  readonly change: number;
  report: PositionReport | null;
}

interface SymbolReports {
  latestAmt: number | null;
  unclaimed: PositionReport[];
  waiting: TrackedFill[];
}

const reportsBySymbol = new Map<string, SymbolReports>();

const keyOf = (walletId: string, symbol: string): string => `${walletId}:${symbol}`;

const reportsOf = (key: string): SymbolReports => {
  const known = reportsBySymbol.get(key);
  if (known) return known;
  const created: SymbolReports = { latestAmt: null, unclaimed: [], waiting: [] };
  reportsBySymbol.set(key, created);
  return created;
};

const belongsInTime = (fill: TrackedFill, report: PositionReport): boolean =>
  report.transactionTime >= fill.transactionTime && report.transactionTime - fill.transactionTime <= REPORT_DELAY_LIMIT_MS;

const indexOfTheFillReported = (waiting: TrackedFill[], report: PositionReport): number => {
  const { change } = report;
  return waiting.findIndex((fill, index) => {
    if (!belongsInTime(fill, report)) return false;
    if (change === null) return true;

    let changeOfTheFills = 0;
    for (const covered of waiting.slice(0, index + 1).reverse()) {
      changeOfTheFills = roundToDecimals(changeOfTheFills + covered.change);
      if (changeOfTheFills === change) return true;
    }
    return false;
  });
};

const matchReportsToFills = (reports: SymbolReports): void => {
  reports.unclaimed = reports.unclaimed.filter((report) => {
    const index = indexOfTheFillReported(reports.waiting, report);
    const fill = reports.waiting[index];
    if (!fill) return true;
    fill.report = report;
    reports.waiting = reports.waiting.slice(index + 1);
    return false;
  });
};

export const rememberPositionReports = (walletId: string, event: FuturesAccountUpdate): void => {
  for (const position of event.a.P) {
    const reports = reportsOf(keyOf(walletId, position.s));
    const positionAmt = parseFloat(position.pa);
    const change = reports.latestAmt === null ? null : roundToDecimals(positionAmt - reports.latestAmt);
    reports.latestAmt = positionAmt;
    if (change === 0) continue;

    const report: PositionReport = { transactionTime: event.T, positionAmt, entryPrice: parseFloat(position.ep), change };
    reports.unclaimed = [...reports.unclaimed, report].slice(-EVENTS_KEPT_PER_SYMBOL);
    matchReportsToFills(reports);
  }
};

export const trackFill = (walletId: string, event: FuturesOrderUpdate): TrackedFill => {
  const key = keyOf(walletId, event.o.s);
  const quantity = parseFloat(event.o.l);
  const fill: TrackedFill = {
    key,
    transactionTime: event.T,
    change: event.o.S === 'BUY' ? quantity : -quantity,
    report: null,
  };
  const reports = reportsOf(key);
  reports.waiting = [...reports.waiting, fill].slice(-EVENTS_KEPT_PER_SYMBOL);
  matchReportsToFills(reports);
  return fill;
};

export const stopWaitingForReport = (fill: TrackedFill): void => {
  const reports = reportsOf(fill.key);
  reports.waiting = reports.waiting.filter((waiting) => waiting !== fill);
};

export const sizeOnSide = (positionAmt: number, side: PositionSide): number =>
  Math.max(0, side === 'LONG' ? positionAmt : -positionAmt);

export const latestReportedSize = (walletId: string, symbol: string, side: PositionSide): number =>
  sizeOnSide(reportsBySymbol.get(keyOf(walletId, symbol))?.latestAmt ?? 0, side);

export type FillCoverage = 'COVERED' | 'NOT_COVERED' | 'UNKNOWN';

export const coverageOfFill = (fill: TrackedFill, quantity: number): FillCoverage => {
  const { waiting, unclaimed } = reportsOf(fill.key);
  if (fill.report || !waiting.includes(fill)) return 'COVERED';
  if (roundToDecimals(Math.abs(fill.change)) !== roundToDecimals(quantity)) return 'UNKNOWN';
  return unclaimed.some((report) => belongsInTime(fill, report)) ? 'UNKNOWN' : 'NOT_COVERED';
};

export const isSizeReportedAfter = (fill: TrackedFill): boolean => {
  const { waiting, unclaimed } = reportsOf(fill.key);
  return !!fill.report || !waiting.includes(fill) || unclaimed.some((report) => report.transactionTime > fill.transactionTime);
};
