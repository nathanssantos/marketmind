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
  breakevenPrice?: string | null;
}

export type ExecutionOrder = Order & { leverage?: number; liquidationPrice?: number };

export type ExitType = 'stopLoss' | 'takeProfit';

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
  type: ExitType;
  price: number;
}

export interface SLTPCloseButton extends ScreenBox {
  orderIds: string[];
  type: ExitType;
}

export interface SlTpButtonHitbox extends ScreenBox {
  executionId: string;
  type: ExitType;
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
  orders: ExecutionOrder[];
  totalPnL: number;
  leverage: number;
  liquidationPrice?: number;
  breakevenPrice?: number;
}

export const SLTP_BUTTON = {
  WIDTH: 20,
  HEIGHT: 14,
  GAP: 3,
  BORDER_RADIUS: ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
  FONT_SIZE: 9,
  SL_BG: 'rgba(185, 28, 28, 0.85)',
  TP_BG: 'rgba(15, 118, 56, 0.85)',
  TEXT_COLOR: ORDER_LINE_COLORS.TEXT_WHITE,
} as const;

export const PRICE_TAG_WIDTH = CHART_CONFIG.CANVAS_PADDING_RIGHT;
