import {
    colorize,
    type ColorName,
    type PositionSyncResult,
    type ReconnectionValidationResult,
} from '@marketmind/logger';
import type { PendingOrdersCheckResult } from '@marketmind/logger';
import { DIRECTION, ICONS, dimHeader, dirDisplay, header, joinParts, section, whenAny } from './watcher-log-pieces';

const pnlDisplay = (value: number, suffix = ''): string => {
  if (value > 0) return colorize(`+${value.toFixed(2)}${suffix}`, 'green');
  if (value < 0) return colorize(`${value.toFixed(2)}${suffix}`, 'red');
  return `${value.toFixed(2)}${suffix}`;
};

const ISO_DATE_TIME_LENGTH = 19;
const PRICE_DIGITS = 6;

const priceDisplay = (price: number): string => price.toPrecision(PRICE_DIGITS);

const countOrZero = (icon: string, count: number, noun: string, color: ColorName): string =>
  count > 0 ? colorize(`${icon} ${count} ${noun}`, color) : `${ICONS.SUCCESS} 0 ${noun}`;

const durationOf = ({ startTime, endTime }: { startTime: Date; endTime: Date }): number => endTime.getTime() - startTime.getTime();

type Mismatch = ReconnectionValidationResult['mismatches'][number];

const formatMismatch = (m: Mismatch): string => {
  const timeStr = m.openTime.toISOString().replace('T', ' ').slice(0, ISO_DATE_TIME_LENGTH);
  const status = m.fixed ? colorize(ICONS.SUCCESS, 'green') : colorize(ICONS.ERROR, 'red');
  const diffStr = `${m.diffPercent.toFixed(2)}%`;
  return `    ${colorize(ICONS.WARNING, 'yellow')} ${m.symbol}/${m.interval} ${colorize(timeStr, 'dim')} ` +
    `${m.field.toUpperCase()} ${priceDisplay(m.dbValue)} -> ${priceDisplay(m.apiValue)} ${colorize(diffStr, 'yellow')} ${status}`;
};

export const formatReconnectionValidationResults = (result: ReconnectionValidationResult): string => {
  const summary = joinParts([
    `${result.pairsChecked} pairs`,
    `${result.klinesChecked} klines`,
    countOrZero(ICONS.WARNING, result.totalMismatches, 'mismatches', 'yellow'),
    countOrZero(ICONS.SUCCESS, result.totalFixed, 'fixed', 'green'),
  ]);
  return [
    '',
    header('reconnection validation', result.startTime, durationOf(result)),
    `  ${summary}`,
    ...section('  > OHLC corrections', 'yellow', result.mismatches.map(formatMismatch)),
    '',
  ].join('\n');
};

export const formatPositionSyncResults = (result: PositionSyncResult): string => {
  const headerOf = result.totalOrphaned > 0 || result.totalUnknown > 0 ? header : dimHeader;
  const summary = joinParts([
    `${result.walletsChecked} wallets`,
    countOrZero(ICONS.WARNING, result.totalOrphaned, 'orphaned', 'yellow'),
    countOrZero(ICONS.ERROR, result.totalUnknown, 'unknown', 'red'),
    countOrZero(ICONS.SUCCESS, result.totalUpdated, 'updated', 'cyan'),
  ]);

  return [
    '',
    headerOf('position sync', result.startTime, durationOf(result)),
    `  ${summary}`,
    ...section('  > orphaned positions (closed on exchange but open in DB)', 'yellow', result.orphanedPositions.map((p) =>
      `    ${colorize(ICONS.WARNING, 'yellow')} ${p.symbol} ${dirDisplay(p.side)} ` +
      `entry=${priceDisplay(p.entryPrice)} exit=${priceDisplay(p.exitPrice)} qty=${p.quantity.toPrecision(4)} ` +
      `pnl=${pnlDisplay(p.pnl)} (${pnlDisplay(p.pnlPercent, '%')})`
    )),
    ...section(`  ${ICONS.ERROR} unknown positions (on exchange but NOT in DB - MANUAL CHECK REQUIRED)`, 'red', result.unknownPositions.map((p) =>
      `    ${colorize(ICONS.ERROR, 'red')} ${p.symbol} qty=${p.positionAmt.toPrecision(4)} ` +
      `entry=${priceDisplay(p.entryPrice)} pnl=${pnlDisplay(p.unrealizedPnl)} ` +
      `${p.leverage}x ${p.marginType}`
    )),
    ...section('  > position updates (synced from exchange)', 'cyan', result.updatedPositions.map((p) =>
      `    ${colorize(ICONS.SUCCESS, 'green')} ${p.symbol} ${p.field}: ${priceDisplay(p.oldValue)} -> ${priceDisplay(p.newValue)}`
    )),
    '',
  ].join('\n');
};

type PendingOrderAction = PendingOrdersCheckResult['actions'][number];

const ACTION_LOOKS: Record<PendingOrderAction['action'], { color: ColorName; icon: string }> = {
  FILLED: { color: 'green', icon: ICONS.ACTION },
  EXPIRED: { color: 'yellow', icon: ICONS.SKIP },
  INVALID: { color: 'red', icon: ICONS.ERROR },
  ERROR: { color: 'red', icon: ICONS.WARNING },
  PENDING: { color: 'dim', icon: ICONS.INFO },
};

const detailsOf = ({ action, error, expiresAt, currentPrice }: PendingOrderAction): string => {
  if (error !== undefined) return error;
  if (action === 'EXPIRED' && expiresAt) return `expired at ${expiresAt.toLocaleTimeString()}`;
  return action === 'FILLED' && currentPrice ? `filled at ${priceDisplay(currentPrice)}` : '';
};

const formatPendingOrderAction = (action: PendingOrderAction): string => {
  const { color, icon } = ACTION_LOOKS[action.action];
  const limit = action.limitPrice ? ` limit=${priceDisplay(action.limitPrice)}` : '';
  const details = detailsOf(action);
  const shownDetails = details ? ` ${colorize(details, 'dim')}` : '';
  const sideColor = action.side === DIRECTION.LONG ? 'green' : 'red';
  return `    ${colorize(icon, color)} ${action.symbol} ${colorize(action.side, sideColor)} ${colorize(action.action, color)}${limit}${shownDetails}`;
};

export const formatPendingOrdersCheckResults = (result: PendingOrdersCheckResult): string => {
  const hasActivity = result.expiredCount > 0 || result.invalidCount > 0 || result.filledCount > 0 || result.errorCount > 0;
  const headerOf = hasActivity ? header : dimHeader;
  const summary = joinParts([
    `${result.totalChecked} orders`,
    countOrZero(ICONS.SUCCESS, result.filledCount, 'filled', 'green'),
    countOrZero(ICONS.WARNING, result.expiredCount, 'expired', 'yellow'),
    countOrZero(ICONS.ERROR, result.invalidCount, 'invalid', 'red'),
    whenAny(result.pendingCount, `${ICONS.PENDING} ${result.pendingCount} pending`, 'cyan'),
    whenAny(result.errorCount, `${ICONS.ERROR} ${result.errorCount} errors`, 'red'),
  ]);
  const actionLines = result.actions.filter((a) => a.action !== 'PENDING').map(formatPendingOrderAction);

  return [
    '',
    headerOf('pending orders', result.startTime, durationOf(result)),
    `  ${summary}`,
    ...(actionLines.length > 0 ? ['', ...actionLines] : []),
    '',
  ].join('\n');
};
