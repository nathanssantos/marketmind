import type { Order } from '@marketmind/types';
import type { UseDrawingInteractionResult } from '../drawings/useDrawingInteraction';
import type { GrabbedExit } from '../orderLineHitTest';
import type { ScreenBox } from '../orderLineTypes';
import type { UseGridInteractionResult } from '../useGridInteraction';
import type { OrderDragHandler } from '../useOrderDragHandler';

export type EntrySide = 'long' | 'short';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface OrderPreview {
  price: number;
  type: EntrySide;
}

interface TicketButtonHit {
  drawingId: string;
  rect: ScreenBox;
}

export interface OrderLineHits {
  getHoveredOrder: (x: number, y: number) => Order | null;
  getClickedOrderId: (x: number, y: number) => string | null;
  getClickedTicketButton?: (x: number, y: number) => TicketButtonHit | null;
  getSLTPAtPosition: (x: number, y: number) => GrabbedExit | null;
}

export type OrderDragGestures = Pick<
  OrderDragHandler,
  'isDragging' | 'handleMouseMove' | 'handleMouseDown' | 'handleMouseUp' | 'cancelDrag' | 'handleSLTPMouseDown'
>;

export type GridGestures = Omit<UseGridInteractionResult, 'getPreviewPrices'>;

export type DrawingGestures = Omit<UseDrawingInteractionResult, 'pendingDrawingRef' | 'lastSnapRef'>;

export const LEFT_MOUSE_BUTTON = 0;
export const RIGHT_MOUSE_BUTTON = 2;
export const LEFT_BUTTON_HELD = 1;
