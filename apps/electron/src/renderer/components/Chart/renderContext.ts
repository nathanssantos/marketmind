import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { SquareButton } from './infoTag';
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

export interface ClickableAreas {
  tagsInDrawOrder: ScreenBox[];
  closeButtons: PartOfTag<OrderCloseButton>[];
  actionsButtons: PartOfTag<PositionActionsButton>[];
  orderHitboxes: PartOfTag<OrderHitbox>[];
  sltpHitboxes: PartOfTag<SLTPHitbox>[];
  sltpCloseButtons: PartOfTag<SLTPCloseButton>[];
  slTpButtonHitboxes: PartOfTag<SlTpButtonHitbox>[];
  tsCloseButtons: PartOfTag<TrailingStopCloseButton>[];
}

export const noClickableAreas = (): ClickableAreas => ({
  tagsInDrawOrder: [],
  closeButtons: [],
  actionsButtons: [],
  orderHitboxes: [],
  sltpHitboxes: [],
  sltpCloseButtons: [],
  slTpButtonHitboxes: [],
  tsCloseButtons: [],
});

export interface RenderContext extends ClickableAreas {
  ctx: CanvasRenderingContext2D;
  manager: CanvasManager;
  chartWidth: number;
  chartHeight: number;
  klines: { openTime: number }[];
  currentPrice: number;
  now: number;
  isOrderLoading: (orderId: string) => boolean;
  getFlashAlpha: (orderId: string) => number;
  priceTags: PriceTagEntry[];
  needsAnimation: boolean;
  showProfitLossAreas: boolean;
  showBreakevenLines: boolean;
  breakevenTakerRate: number;
  breakevenLineColor: string;
  infoTagBg: string;
  infoTagText: string;
  currentPriceTag: { y: number; height: number } | null;
  stackPriceTags: boolean;
}

interface TagSize {
  width: number;
  height: number;
}

export const recordTag = (
  rc: Pick<RenderContext, 'tagsInDrawOrder' | 'chartHeight'>,
  y: number,
  { width, height }: TagSize,
): ScreenBox | null => {
  const top = Math.max(0, y - height / 2);
  const bottom = Math.min(rc.chartHeight, y + height / 2);
  if (bottom <= top) return null;
  const tag = { x: 0, y: top, width, height: bottom - top };
  rc.tagsInDrawOrder.push(tag);
  return tag;
};

export const hitAreaOfTag = (y: number, { width, height }: TagSize): ScreenBox => ({ x: 0, y: y - height / 2, width, height });

export const hitAreaOfButton = ({ x, y, size }: SquareButton): ScreenBox => ({ x, y, width: size, height: size });

export const markIfLoading = (rc: RenderContext, orderIds: string[]): boolean => {
  const isLoading = orderIds.some((orderId) => rc.isOrderLoading(orderId));
  if (isLoading) rc.needsAnimation = true;
  return isLoading;
};

export const highestFlashAlpha = (rc: RenderContext, orderIds: string[], keySuffix = ''): number =>
  orderIds.reduce((highest, orderId) => Math.max(highest, rc.getFlashAlpha(`${orderId}${keySuffix}`)), 0);
