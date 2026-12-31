import { FIBONACCI_DEFAULT_COLOR, getLevelColor as getFibonacciLevelColor } from '@marketmind/fibonacci';
import { calculateAutoFibonacci } from '@renderer/lib/indicators/fibonacci';
import { CHART_CONFIG, INDICATOR_LINE_WIDTHS } from '@shared/constants';
import { saveAndClipToPriceArea } from './priceArea';
import type { GenericRenderer } from './types';

const FIBONACCI_LOOKBACK = 50;
const LEVEL_DASH = [4, 4];
const LABEL_FONT = '10px monospace';
const LABEL_GAP = 4;
const DEEP_RETRACEMENT = 0.886;
const FIRST_EXTENSION = 1.382;
const HIDDEN_LEVELS = new Set([DEEP_RETRACEMENT, FIRST_EXTENSION]);

export const renderFibonacci: GenericRenderer = ({ manager, colors }) => {
  const dimensions = manager.getDimensions();
  const canvasCtx = manager.getContext();
  if (!canvasCtx || !dimensions) return;

  const fibonacciData = calculateAutoFibonacci(manager.getKlines(), FIBONACCI_LOOKBACK);
  if (!fibonacciData) return;

  const lineEndX = dimensions.chartWidth - CHART_CONFIG.CHART_RIGHT_MARGIN;

  saveAndClipToPriceArea(canvasCtx, dimensions);
  for (const { level, price, label } of fibonacciData.levels) {
    if (HIDDEN_LEVELS.has(level)) continue;

    const y = manager.priceToY(price);
    if (y < 0 || y > dimensions.chartHeight) continue;

    const color = getFibonacciLevelColor(level, colors.fibonacci, FIBONACCI_DEFAULT_COLOR);
    canvasCtx.strokeStyle = color;
    canvasCtx.lineWidth = INDICATOR_LINE_WIDTHS.OVERLAY;
    canvasCtx.setLineDash(LEVEL_DASH);
    canvasCtx.beginPath();
    canvasCtx.moveTo(0, y);
    canvasCtx.lineTo(lineEndX, y);
    canvasCtx.stroke();
    canvasCtx.setLineDash([]);

    canvasCtx.fillStyle = color;
    canvasCtx.font = LABEL_FONT;
    canvasCtx.textAlign = 'right';
    canvasCtx.textBaseline = 'middle';
    canvasCtx.fillText(label, lineEndX - LABEL_GAP, y);
  }
  canvasCtx.restore();
};
