import { getLiquidityLUTs } from '@renderer/components/Chart/liquidityLUTs';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { heatmapLevelsBetween } from './heatmapLevels';
import { firstVisibleIndex, saveAndClipToPriceArea, visibleEndIndex } from './priceArea';
import type { GenericRenderer } from './types';

const STRONGEST_INTENSITY = 255;
const FAINTEST_VISIBLE_INTENSITY = 3;
const SMALLEST_CELL_HEIGHT = 2;

interface LevelsToPaint {
  canvasCtx: CanvasRenderingContext2D;
  levels: Map<number, number>;
  lut: string[];
  manager: CanvasManager;
  x: number;
  columnWidth: number;
  cellHeight: number;
  chartHeight: number;
  intensityPerUnit: number;
}

const paintLevels = ({ canvasCtx, levels, lut, manager, x, columnWidth, cellHeight, chartHeight, intensityPerUnit }: LevelsToPaint): void => {
  for (const [price, quantity] of levels) {
    const intensity = Math.min(STRONGEST_INTENSITY, Math.trunc(quantity * intensityPerUnit));
    const color = lut[intensity];
    if (intensity < FAINTEST_VISIBLE_INTENSITY || !color) continue;
    const y = manager.priceToY(price);
    if (y + cellHeight < 0 || y > chartHeight) continue;
    canvasCtx.fillStyle = color;
    canvasCtx.fillRect(x, y - cellHeight / 2, columnWidth, cellHeight);
  }
};

export const renderLiquidityHeatmap: GenericRenderer = ({ manager, external }) => {
  const data = external?.liquidityHeatmapRef?.current;
  if (!data || data.buckets.length === 0 || data.maxQuantity <= 0) return;

  const canvasCtx = manager.getContext();
  const dimensions = manager.getDimensions();
  if (!canvasCtx || !dimensions) return;

  const klines = manager.getKlines();
  const viewport = manager.getViewport();
  const visibleStart = firstVisibleIndex(viewport);
  const visibleEnd = visibleEndIndex(viewport, klines.length);
  const firstVisible = klines[visibleStart];
  if (visibleStart >= visibleEnd || viewport.end <= viewport.start || !firstVisible) return;

  const { bid: bidLut, ask: askLut } = getLiquidityLUTs(external.liquidityColorMode ?? 'colored');
  const { chartWidth, chartHeight } = dimensions;
  const columnWidth = Math.max(1, chartWidth / (viewport.end - viewport.start));
  const referencePrice = Number(firstVisible.close);
  const binHeight = Math.abs(manager.priceToY(referencePrice) - manager.priceToY(referencePrice + data.priceBinSize));
  const cellHeight = Math.max(SMALLEST_CELL_HEIGHT, binHeight);
  const intensityPerUnit = STRONGEST_INTENSITY / data.maxQuantity;

  saveAndClipToPriceArea(canvasCtx, dimensions);
  let searchStart = 0;
  for (let index = visibleStart; index < visibleEnd; index++) {
    const kline = klines[index];
    const x = manager.indexToX(index);
    if (!kline || x + columnWidth <= 0 || x >= chartWidth) continue;

    const { bids, asks, nextSearchStart } = heatmapLevelsBetween(data.buckets, kline.openTime, kline.closeTime, searchStart);
    searchStart = nextSearchStart;

    paintLevels({ canvasCtx, levels: bids, lut: bidLut, manager, x, columnWidth, cellHeight, chartHeight, intensityPerUnit });
    paintLevels({ canvasCtx, levels: asks, lut: askLut, manager, x, columnWidth, cellHeight, chartHeight, intensityPerUnit });
  }
  canvasCtx.restore();
};
