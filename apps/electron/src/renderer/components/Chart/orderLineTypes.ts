import type { EntryOrderType, FibonacciProjectionData, MarketType, Order, PositionSide } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants';
import { ORDER_LINE_COLORS, ORDER_LINE_LAYOUT } from '@shared/constants/chartColors';

export interface BackendExecution {
  id: string;
  symbol: string;
  side: PositionSide;
  entryPrice: string;
  quantity: string;
  stopLoss: string | null;
  takeProfit: string | null;
  status: string | null;
  setupType: string | null;
  profileId?: string | null;
  entryOrderType?: EntryOrderType | null;
  marketType?: MarketType | null;
  openedAt?: string | Date | null;
  triggerKlineOpenTime?: number | null;
  fibonacciProjection?: FibonacciProjectionData | null;
  leverage?: number;
  liquidationPrice?: string | null;
  entryFee?: string | null;
  commissionAsset?: string | null;
  accumulatedFunding?: string | null;
  /** Binance's break-even price snapshot (captured in handle-account-events
   *  from ACCOUNT_UPDATE.P[].bep). The chart's BE line prefers this over the
   *  default round-trip-taker computation when present. */
  breakevenPrice?: string | null;
}

export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PartOfTag<T> = T & { tag: ScreenBox | null };

export interface TrailingStopCloseButton {
  x: number;
  y: number;
  size: number;
}

export interface OrderCloseButton extends ScreenBox {
  orderId: string;
}

export interface PositionActionsButton extends ScreenBox {
  positionId: string;
}

export interface OrderHitbox extends ScreenBox {
  orderId: string;
  order: Order;
}

export interface SLTPHitbox extends ScreenBox {
  orderId: string;
  type: 'stopLoss' | 'takeProfit';
  price: number;
}

export interface SLTPCloseButton extends ScreenBox {
  orderIds: string[];
  type: 'stopLoss' | 'takeProfit';
}

export interface SlTpButtonHitbox extends ScreenBox {
  executionId: string;
  type: 'stopLoss' | 'takeProfit';
}

export interface PendingSetup {
  id: string;
  type: string;
  direction: PositionSide;
  entryPrice: number;
  limitEntryPrice?: number;
  entryOrderType?: 'MARKET' | 'LIMIT';
  stopLoss?: number;
  takeProfit?: number;
  riskRewardRatio: number;
  confidence: number;
  klineIndex: number;
  label?: string;
}

export interface TrailingStopLine {
  side: PositionSide;
  entryPrice: number;
  activationPrice: number | null;
}

export interface GroupedPosition {
  symbol: string;
  netQuantity: number;
  avgPrice: number;
  orderIds: string[];
  orders: Order[];
  totalPnL: number;
  leverage: number;
  liquidationPrice?: number;
  /** Binance's authoritative break-even price for the position, when known.
   *  Picked up from the underlying Order's `breakevenPrice` field, which
   *  flows from ACCOUNT_UPDATE.bep stored on `tradeExecutions`. */
  breakevenPrice?: number;
}

export const SLTP_BUTTON = {
  WIDTH: 20,
  HEIGHT: 14,
  GAP: 3,
  BORDER_RADIUS: ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
  FONT_SIZE: 9,
  SL_BG: 'rgba(185, 28, 28, 0.85)',
  SL_BORDER: ORDER_LINE_COLORS.SL_LOSS_LINE,
  TP_BG: 'rgba(15, 118, 56, 0.85)',
  TP_BORDER: ORDER_LINE_COLORS.TP_LINE,
  TEXT_COLOR: ORDER_LINE_COLORS.TEXT_WHITE,
} as const;

export const PRICE_TAG_WIDTH = CHART_CONFIG.CANVAS_PADDING_RIGHT;
