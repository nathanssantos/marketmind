import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useOrderFlashStore } from '@renderer/store/orderFlashStore';
import { useChartOverlayEffects } from '../useChartOverlayEffects';
import { useChartRenderPipeline, type UseChartRenderPipelineProps } from '../useChartRenderPipeline';

vi.mock('../chartPreviewRenderers', () => ({
  renderDragPreview: vi.fn(),
  renderSlTpPreview: vi.fn(),
  renderTsPreview: vi.fn(),
  renderOrderPreview: vi.fn(),
}));

const everyRenderer = <T,>(): T => new Proxy({}, { get: () => () => undefined }) as T;

const makeManager = () => {
  const steps: string[] = [];
  let drawFrame: () => void = () => undefined;
  const manager = {
    getDirtyFlags: () => ({ overlays: true }),
    hasBaseSnapshot: () => true,
    restoreBaseLayer: () => true,
    clearDirtyFlags: () => steps.push('clean'),
    markDirty: (layer: string) => steps.push(`repaint ${layer}`),
    setRenderCallback: (callback: (() => void) | null) => {
      if (callback) drawFrame = callback;
    },
  } as unknown as CanvasManager;
  return { manager, steps, drawFrame: () => drawFrame() };
};

const frameSteps = (orderLinesAnimate: boolean): string[] => {
  const { manager, steps, drawFrame } = makeManager();
  renderHook(() =>
    useChartRenderPipeline({
      manager,
      colors: {},
      allExecutions: [],
      baseRenderers: everyRenderer(),
      genericRenderers: everyRenderer(),
      renderOrderLines: () => orderLinesAnimate,
      renderGridPreview: vi.fn(),
      renderDrawings: vi.fn(),
      renderEventScale: vi.fn(),
      renderCandlePatterns: vi.fn(),
      renderStrategies: vi.fn(),
    } as unknown as UseChartRenderPipelineProps),
  );
  drawFrame();
  return steps;
};

describe('repainting the order lines', () => {
  beforeEach(() => useOrderFlashStore.getState().flashes.clear());

  it('asks for the next frame while a line on screen is animating', () => {
    expect(frameSteps(true)).toEqual(['clean', 'repaint overlays']);
  });

  it('rests when no line on screen is animating', () => {
    expect(frameSteps(false)).toEqual(['clean']);
  });

  it('paints once when an order flashes, and leaves the rest to the drawing', () => {
    const { manager, steps } = makeManager();
    renderHook(() =>
      useChartOverlayEffects({
        manager,
        allExecutions: [],
        orderLoadingMapRef: { current: new Map() },
        backendExecutions: undefined,
        exchangeOpenOrders: undefined,
        exchangeAlgoOrders: undefined,
      }),
    );
    steps.length = 0;
    useOrderFlashStore.getState().flashOrder('order-1');
    expect(steps).toEqual(['repaint overlays']);
  });
});
