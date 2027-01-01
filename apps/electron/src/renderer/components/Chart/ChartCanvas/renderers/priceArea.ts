import type { Viewport } from '@marketmind/types';
import type { Dimensions } from '@renderer/utils/canvas/coordinateSystem';

export const firstVisibleIndex = ({ start }: Viewport): number => Math.max(0, Math.floor(start));

export const visibleEndIndex = ({ end }: Viewport, klineCount: number): number => Math.min(klineCount, Math.ceil(end));

export const saveAndClipToPriceArea = (ctx: CanvasRenderingContext2D, { chartWidth, chartHeight }: Dimensions): void => {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, chartWidth, chartHeight);
  ctx.clip();
};
