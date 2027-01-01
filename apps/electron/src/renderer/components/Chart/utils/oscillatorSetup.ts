import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG } from '@shared/constants';
import { createDynamicValueToY, createNormalizedValueToY } from './oscillatorRendering';

export interface OscillatorSetup {
  ctx: CanvasRenderingContext2D;
  chartWidth: number;
  panelTop: number;
  panelHeight: number;
  visibleStart: number;
  visibleEnd: number;
  klineWidth: number;
  indexToX: (index: number) => number;
  isFlipped: boolean;
}

export const getOscillatorSetup = (manager: CanvasManager, panelId: string): OscillatorSetup | null => {
  const ctx = manager.getContext();
  const dimensions = manager.getDimensions();
  const panelInfo = manager.getPanelInfo(panelId);
  if (!ctx || !dimensions || !panelInfo) return null;

  const viewport = manager.getViewport();
  const { chartWidth } = dimensions;
  const klineWidth = chartWidth / (viewport.end - viewport.start);

  return {
    ctx,
    chartWidth,
    panelTop: panelInfo.y,
    panelHeight: panelInfo.height,
    visibleStart: Math.floor(viewport.start),
    visibleEnd: Math.ceil(viewport.end),
    klineWidth,
    indexToX: (index) => (index - viewport.start) * klineWidth + klineWidth / 2,
    isFlipped: manager.isFlipped(),
  };
};

export const valueToYBetween = (
  { panelTop, panelHeight, isFlipped }: OscillatorSetup,
  minValue: number,
  maxValue: number,
): ((value: number) => number) =>
  createDynamicValueToY({ panelTop, panelHeight, padding: CHART_CONFIG.PANEL_PADDING, minValue, maxValue, flipped: isFlipped });

export const valueToYOfFixedRange = (setup: OscillatorSetup, { min, max }: { min: number; max: number }): ((value: number) => number) =>
  min === 0 && max === 100
    ? createNormalizedValueToY({
      panelTop: setup.panelTop,
      panelHeight: setup.panelHeight,
      padding: CHART_CONFIG.PANEL_PADDING,
      flipped: setup.isFlipped,
    })
    : valueToYBetween(setup, min, max);
