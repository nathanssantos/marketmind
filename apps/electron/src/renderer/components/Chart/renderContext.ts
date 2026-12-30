import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

import type {
  OrderCloseButton,
  OrderHitbox,
  PartOfTag,
  PositionActionsButton,
  ScreenBox,
  SLTPCloseButton,
  SLTPHitbox,
  SlTpButtonHitbox,
  TrailingStopCloseButton,
} from './orderLineTypes';

export interface PriceTagEntry {
  priceText: string;
  y: number;
  fillColor: string;
  flashAlpha?: number;
}

export interface RenderContext {
  ctx: CanvasRenderingContext2D;
  manager: CanvasManager;
  chartWidth: number;
  chartHeight: number;
  klines: Array<{ openTime: number }>;
  currentPrice: number;
  now: number;
  isOrderLoading: (orderId: string) => boolean;
  getFlashAlpha: (orderId: string) => number;
  priceTags: PriceTagEntry[];
  tagsInDrawOrder: ScreenBox[];
  closeButtons: PartOfTag<OrderCloseButton>[];
  actionsButtons: PartOfTag<PositionActionsButton>[];
  orderHitboxes: PartOfTag<OrderHitbox>[];
  sltpHitboxes: PartOfTag<SLTPHitbox>[];
  sltpCloseButtons: PartOfTag<SLTPCloseButton>[];
  slTpButtonHitboxes: PartOfTag<SlTpButtonHitbox>[];
  tsCloseButtons: PartOfTag<TrailingStopCloseButton>[];
  needsAnimation: boolean;
  showProfitLossAreas: boolean;
  showBreakevenLines: boolean;
  breakevenTakerRate: number;
  /** Theme-aware base color for the BE line (typically `colors.text`). Alpha is applied at draw time. */
  breakevenLineColor: string;
  infoTagBg: string;
  infoTagText: string;
  currentPriceTag: { y: number; height: number } | null;
  stackPriceTags: boolean;
}

export const recordTag = (
  rc: Pick<RenderContext, 'tagsInDrawOrder' | 'chartHeight'>,
  y: number,
  { width, height }: { width: number; height: number },
): ScreenBox | null => {
  const top = Math.max(0, y - height / 2);
  const bottom = Math.min(rc.chartHeight, y + height / 2);
  if (bottom <= top) return null;
  const tag = { x: 0, y: top, width, height: bottom - top };
  rc.tagsInDrawOrder.push(tag);
  return tag;
};
