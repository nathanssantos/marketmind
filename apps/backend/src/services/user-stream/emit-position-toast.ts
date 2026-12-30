import type { AppNotificationPayload, NoticeTranslation, PositionSide, TradeNotificationPayload } from '@marketmind/types';
import { formatNumberForBinance } from '../../utils/formatters';
import type { ProtectionLeg } from '../trading/entry-protection';

interface ToastEmitter {
  emitTradeNotification(walletId: string, payload: TradeNotificationPayload): void;
}

export interface PositionCloseToastInput {
  executionId: string;
  symbol: string;
  side: PositionSide;
  exitPrice: number;
  pnl: number;
  pnlPercent: number;
  exitReason: string;
  source?: 'EXIT_FILL' | 'ALGO_VERIFY' | 'ORPHAN_CLEANUP' | 'UNTRACKED_FILL' | 'MANUAL';
}

const REASON_LABELS: Record<string, string> = {
  STOP_LOSS: 'Stop Loss',
  TAKE_PROFIT: 'Take Profit',
  TRAILING_STOP: 'Trailing Stop',
  LIQUIDATION: 'Liquidation',
  MANUAL: 'Manual close',
  REDUCE_ORDER: 'Reduce order',
  ALGO_VERIFICATION: 'Stop Loss',
  RECONCILED: 'Reconciled close',
};

const SOURCE_SUFFIX: Record<NonNullable<PositionCloseToastInput['source']>, string> = {
  EXIT_FILL: '',
  ALGO_VERIFY: ' (verified)',
  ORPHAN_CLEANUP: ' (orphan cleanup)',
  UNTRACKED_FILL: ' (reconciled)',
  MANUAL: '',
};

export function buildPositionClosedToast(input: PositionCloseToastInput): TradeNotificationPayload {
  const { executionId, symbol, side, exitPrice, pnl, pnlPercent, exitReason, source = 'EXIT_FILL' } = input;
  const isProfit = pnl >= 0;
  const reasonLabel = REASON_LABELS[exitReason] ?? exitReason;
  const suffix = SOURCE_SUFFIX[source];
  const urgency: TradeNotificationPayload['urgency'] = exitReason === 'LIQUIDATION' ? 'critical' : 'normal';

  return {
    type: 'POSITION_CLOSED',
    title: `${reasonLabel} hit · ${symbol}${suffix}`,
    body: `${side} closed at ${exitPrice.toFixed(2)} · ${isProfit ? '+' : ''}${pnl.toFixed(2)} (${isProfit ? '+' : ''}${pnlPercent.toFixed(2)}%)`,
    urgency,
    data: {
      executionId,
      symbol,
      side,
      exitPrice: exitPrice.toString(),
      pnl: pnl.toString(),
      pnlPercent: pnlPercent.toString(),
      exitReason,
    },
  };
}

export function emitPositionClosedToast(
  wsService: ToastEmitter,
  walletId: string,
  input: PositionCloseToastInput,
): void {
  wsService.emitTradeNotification(walletId, buildPositionClosedToast(input));
}

export interface PositionOpenedToastInput {
  executionId: string;
  symbol: string;
  side: PositionSide;
  entryPrice: number;
  quantity: number;
  source?: 'LIMIT_FILL' | 'MANUAL_FILL';
}

const OPEN_SOURCE_SUFFIX: Record<NonNullable<PositionOpenedToastInput['source']>, string> = {
  LIMIT_FILL: '',
  MANUAL_FILL: ' (manual)',
};

export function buildPositionOpenedToast(input: PositionOpenedToastInput): TradeNotificationPayload {
  const { executionId, symbol, side, entryPrice, quantity, source = 'LIMIT_FILL' } = input;
  const suffix = OPEN_SOURCE_SUFFIX[source];

  return {
    type: 'POSITION_OPENED',
    title: `Position opened · ${symbol}${suffix}`,
    body: `${side} · qty ${quantity} @ ${entryPrice.toFixed(2)}`,
    urgency: 'normal',
    data: {
      executionId,
      symbol,
      side,
      entryPrice: entryPrice.toString(),
    },
  };
}

export function emitPositionOpenedToast(
  wsService: ToastEmitter,
  walletId: string,
  input: PositionOpenedToastInput,
): void {
  wsService.emitTradeNotification(walletId, buildPositionOpenedToast(input));
}

export interface PositionPyramidedToastInput {
  executionId: string;
  symbol: string;
  side: PositionSide;
  addedQuantity: number;
  addedPrice: number;
  newAvgEntryPrice: number;
  newQuantity: number;
}

export function buildPositionPyramidedToast(input: PositionPyramidedToastInput): TradeNotificationPayload {
  const { executionId, symbol, side, addedQuantity, addedPrice, newAvgEntryPrice, newQuantity } = input;
  return {
    type: 'POSITION_PYRAMIDED',
    title: `Pyramided · ${symbol}`,
    body: `${side} +${addedQuantity} @ ${addedPrice.toFixed(2)} · total ${newQuantity} @ avg ${newAvgEntryPrice.toFixed(2)}`,
    urgency: 'normal',
    data: {
      executionId,
      symbol,
      side,
      entryPrice: newAvgEntryPrice.toString(),
    },
  };
}

export function emitPositionPyramidedToast(
  wsService: ToastEmitter,
  walletId: string,
  input: PositionPyramidedToastInput,
): void {
  wsService.emitTradeNotification(walletId, buildPositionPyramidedToast(input));
}

export interface PositionPartialCloseToastInput {
  executionId: string;
  symbol: string;
  side: PositionSide;
  closedQuantity: number;
  remainingQuantity: number;
  exitPrice: number;
  partialPnl: number;
}

export function buildPositionPartialCloseToast(input: PositionPartialCloseToastInput): TradeNotificationPayload {
  const { executionId, symbol, side, closedQuantity, remainingQuantity, exitPrice, partialPnl } = input;
  const isProfit = partialPnl >= 0;
  return {
    type: 'POSITION_PARTIAL_CLOSE',
    title: `Partial close · ${symbol}`,
    body: `${side} -${closedQuantity} @ ${exitPrice.toFixed(2)} · ${isProfit ? '+' : ''}${partialPnl.toFixed(2)} · ${remainingQuantity} remaining`,
    urgency: 'normal',
    data: {
      executionId,
      symbol,
      side,
      exitPrice: exitPrice.toString(),
      pnl: partialPnl.toString(),
    },
  };
}

export function emitPositionPartialCloseToast(
  wsService: ToastEmitter,
  walletId: string,
  input: PositionPartialCloseToastInput,
): void {
  wsService.emitTradeNotification(walletId, buildPositionPartialCloseToast(input));
}

export interface LegNotResized {
  symbol: string;
  leg: ProtectionLeg;
  covered: string | null;
  quantity: string;
  reason: string;
}

const PROTECTION_LEG_NAMES: Record<ProtectionLeg, string> = {
  STOP_LOSS: 'stop loss',
  TAKE_PROFIT: 'take profit',
};

const LEG_NOT_RESIZED_TITLES: Record<ProtectionLeg, string> = {
  STOP_LOSS: 'Stop loss not resized',
  TAKE_PROFIT: 'Take profit not resized',
};

const formatStoredNumber = (value: string): string => formatNumberForBinance(parseFloat(value));

const translateLegNotResized = ({ symbol, leg, covered, quantity, reason }: LegNotResized): NoticeTranslation =>
  covered === null
    ? { key: leg === 'STOP_LOSS' ? 'stopResizeFailed' : 'targetResizeFailed', params: { symbol, quantity, reason } }
    : { key: leg === 'STOP_LOSS' ? 'stopNotResized' : 'targetNotResized', params: { symbol, covered, quantity, reason } };

export function buildLegNotResizedToast(notice: LegNotResized): AppNotificationPayload {
  const { symbol, leg, reason } = notice;
  const quantity = formatStoredNumber(notice.quantity);
  const onlyPriceRefused = notice.covered !== null && parseFloat(notice.covered) === parseFloat(notice.quantity);
  const covered = notice.covered === null || onlyPriceRefused ? null : formatStoredNumber(notice.covered);
  const state = covered === null
    ? `could not be resized to the ${quantity} position`
    : `still covers ${covered} of the ${quantity} position`;
  return {
    type: 'error',
    title: LEG_NOT_RESIZED_TITLES[leg],
    message: `${symbol}: the ${PROTECTION_LEG_NAMES[leg]} ${state}. The app will try again. Reason: ${reason}`,
    translation: translateLegNotResized({ symbol, leg, covered, quantity, reason }),
  };
}

export function buildPositionAlreadyClosedNotification(symbol: string): AppNotificationPayload {
  return {
    type: 'info',
    title: 'Position already closed',
    message: `${symbol}: this position was no longer open on the exchange. The app closed the trade with the exit price, fees and result from the exchange.`,
    translation: { key: 'positionAlreadyClosed', params: { symbol } },
  };
}

const LEG_RESIZE_GIVEN_UP_TITLES: Record<ProtectionLeg, string> = {
  STOP_LOSS: 'Stop loss still not resized',
  TAKE_PROFIT: 'Take profit still not resized',
};

export function buildLegResizeGivenUpToast({ symbol, leg, quantity: storedQuantity, reason }: LegNotResized): AppNotificationPayload {
  const quantity = formatStoredNumber(storedQuantity);
  return {
    type: 'error',
    title: LEG_RESIZE_GIVEN_UP_TITLES[leg],
    message: `${symbol}: the ${PROTECTION_LEG_NAMES[leg]} could not be adjusted to the ${quantity} position, and the app stopped trying. Set it again. Reason: ${reason}`,
    translation: { key: leg === 'STOP_LOSS' ? 'stopResizeGivenUp' : 'targetResizeGivenUp', params: { symbol, quantity, reason } },
  };
}

export function buildResizeNotRunToast(symbol: string): AppNotificationPayload {
  return {
    type: 'error',
    title: 'Protection not adjusted',
    message: `${symbol}: the position changed size, but the app could not adjust its protection orders and stopped trying. Check them on Binance.`,
    translation: { key: 'resizeNotRun', params: { symbol } },
  };
}

export interface LeftoverPosition {
  symbol: string;
  quantity: string;
}

export function buildLeftoverClosedNotification({ symbol, quantity }: LeftoverPosition): AppNotificationPayload {
  return {
    type: 'warning',
    title: 'Leftover position closed',
    message: `${symbol}: ${quantity} was left on the exchange after the close. The app closed it with a market order.`,
    translation: { key: 'leftoverClosed', params: { symbol, quantity } },
  };
}

export function buildLeftoverNotClosedNotification({ symbol, quantity, reason }: LeftoverPosition & { reason: string }): AppNotificationPayload {
  return {
    type: 'warning',
    title: 'Leftover position not closed',
    message: `${symbol}: ${quantity} was left on the exchange after the close. The market order to close it was refused: ${reason}`,
    translation: { key: 'leftoverNotClosed', params: { symbol, quantity, reason } },
  };
}

export interface OldProtectionOrderNotice {
  symbol: string;
  leg: ProtectionLeg;
  orderId: string;
  triggerPrice?: string | null;
  attempts: number;
}

const OLD_ORDER_STILL_OPEN_TITLES: Record<ProtectionLeg, string> = {
  STOP_LOSS: 'Old stop loss still on the exchange',
  TAKE_PROFIT: 'Old take profit still on the exchange',
};

const describeOrder = ({ orderId, triggerPrice }: OldProtectionOrderNotice): string =>
  triggerPrice ? `order at ${formatStoredNumber(triggerPrice)} (id ${orderId})` : `order (id ${orderId})`;

const oldOrderParams = ({ symbol, orderId, triggerPrice }: OldProtectionOrderNotice) =>
  triggerPrice ? { symbol, orderId, price: formatStoredNumber(triggerPrice) } : null;

const translateOldOrderStillOpen = (notice: OldProtectionOrderNotice): { translation?: NoticeTranslation } => {
  const params = oldOrderParams(notice);
  return params ? { translation: { key: notice.leg === 'STOP_LOSS' ? 'oldStopStillOpen' : 'oldTargetStillOpen', params } } : {};
};

const translateOldOrderNotCancelled = (notice: OldProtectionOrderNotice & { reason: string }): { translation?: NoticeTranslation } => {
  const params = oldOrderParams(notice);
  return params ? { translation: { key: notice.leg === 'STOP_LOSS' ? 'oldStopNotCancelled' : 'oldTargetNotCancelled', params: { ...params, reason: notice.reason } } } : {};
};

export function buildOldProtectionOrderStillOpenToast(notice: OldProtectionOrderNotice): AppNotificationPayload {
  return {
    type: 'error',
    title: OLD_ORDER_STILL_OPEN_TITLES[notice.leg],
    message: `${notice.symbol}: the new ${PROTECTION_LEG_NAMES[notice.leg]} is in place, but the old ${describeOrder(notice)} could not be cancelled. The app will try again ${notice.attempts} times over the next few minutes.`,
    ...translateOldOrderStillOpen(notice),
  };
}

export function buildOldProtectionOrderNotCancelledToast(notice: OldProtectionOrderNotice & { reason: string }): AppNotificationPayload {
  return {
    type: 'error',
    title: OLD_ORDER_STILL_OPEN_TITLES[notice.leg],
    message: `${notice.symbol}: the old ${PROTECTION_LEG_NAMES[notice.leg]} ${describeOrder(notice)} is still on the exchange after ${notice.attempts} more attempts. Cancel it on Binance. Reason: ${notice.reason}`,
    ...translateOldOrderNotCancelled(notice),
  };
}

export interface OrderLeftAfterCloseNotice {
  symbol: string;
  leg: ProtectionLeg | null;
  orderId: string;
  price: string | null;
}

const keepsTrying = (symbol: string): string =>
  `could not be cancelled. The app will keep trying for a few minutes. Do not open another position on ${symbol} before it is gone.`;

export function buildOrderLeftAfterCloseToast({ symbol, leg, orderId, price }: OrderLeftAfterCloseNotice): AppNotificationPayload {
  const base = { type: 'error', title: 'Order left after the close' } as const;
  if (!price) {
    return {
      ...base,
      message: `${symbol}: the position is closed, but an order (id ${orderId}) ${keepsTrying(symbol)}`,
      translation: { key: 'orderLeftAfterCloseUnpriced', params: { symbol, orderId } },
    };
  }

  const params = { symbol, orderId, price: formatStoredNumber(price) };
  const order = `order at ${params.price} (id ${orderId})`;
  if (!leg) {
    return {
      ...base,
      message: `${symbol}: the position is closed, but an ${order} ${keepsTrying(symbol)}`,
      translation: { key: 'orderLeftAfterClose', params },
    };
  }
  return {
    ...base,
    message: `${symbol}: the position is closed, but its ${PROTECTION_LEG_NAMES[leg]} ${order} ${keepsTrying(symbol)}`,
    translation: { key: leg === 'STOP_LOSS' ? 'stopLeftAfterClose' : 'targetLeftAfterClose', params },
  };
}

export function buildOrderNotCancelledAfterCloseToast(notice: OrderLeftAfterCloseNotice & { attempts: number; reason: string }): AppNotificationPayload {
  const { symbol, leg, orderId, price, attempts, reason } = notice;
  if (leg && price) return buildOldProtectionOrderNotCancelledToast({ symbol, leg, orderId, triggerPrice: price, attempts, reason });

  const shownPrice = price ? formatStoredNumber(price) : null;
  const order = shownPrice ? `${orderId} at ${shownPrice}` : orderId;
  return {
    type: 'error',
    title: 'Order not cancelled',
    message: `${symbol}: the order ${order} is still on the exchange after the last attempt. Cancel it on the exchange. Reason: ${reason}`,
    translation: shownPrice
      ? { key: 'orderNotCancelled', params: { symbol, orderId, price: shownPrice, reason } }
      : { key: 'orderNotCancelledUnpriced', params: { symbol, orderId, reason } },
  };
}

export interface TrailingStopNotMovedNotice {
  symbol: string;
  stopLoss: string;
  reason: string;
}

export function buildTrailingStopNotMovedToast({ symbol, stopLoss, reason }: TrailingStopNotMovedNotice): AppNotificationPayload {
  const price = formatStoredNumber(stopLoss);
  return {
    type: 'error',
    title: 'Trailing stop not moved',
    message: `${symbol}: the trailing stop could not move the stop loss. It stays at ${price} on the exchange, and the app will keep trying. Reason: ${reason}`,
    translation: { key: 'trailingStopNotMoved', params: { symbol, price, reason } },
  };
}

export function buildTrailingStopWithoutStopToast(symbol: string): AppNotificationPayload {
  return {
    type: 'warning',
    title: 'Trailing stop has nothing to move',
    message: `${symbol}: trailing is on, but this position has no stop loss on the exchange. Set a stop loss and the trailing will move it.`,
    translation: { key: 'trailingStopWithoutStop', params: { symbol } },
  };
}
