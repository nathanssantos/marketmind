import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useOrderFlashStore } from '@renderer/store/orderFlashStore';
import { useChartOverlayEffects } from '../useChartOverlayEffects';
import { renderOrderPreview } from '../chartPreviewRenderers';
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

const pipelineProps = (overrides: Partial<Record<keyof UseChartRenderPipelineProps, unknown>>): UseChartRenderPipelineProps => ({
  colors: {},
  allExecutions: [],
  baseRenderers: everyRenderer(),
  genericRenderers: everyRenderer(),
  renderOrderLines: () => false,
  renderGridPreview: vi.fn(),
  renderDrawings: vi.fn(),
  renderEventScale: vi.fn(),
  renderCandlePatterns: vi.fn(),
  renderStrategies: vi.fn(),
  orderPreviewRef: { current: null },
  ...overrides,
} as unknown as UseChartRenderPipelineProps);

const frameSteps = (orderLinesAnimate: boolean): string[] => {
  const { manager, steps, drawFrame } = makeManager();
  renderHook(() => useChartRenderPipeline(pipelineProps({ manager, renderOrderLines: () => orderLinesAnimate })));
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

  it('draws the preview tags with the colours of the theme in use', () => {
    const { manager, drawFrame } = makeManager();
    const dark = { background: 'black', text: 'white' };
    const light = { background: 'white', text: 'black' };
    const { rerender } = renderHook(({ colors }) => useChartRenderPipeline(pipelineProps({ manager, colors, symbol: 'BTCUSDT', orderPreviewRef: { current: { price: 100, type: 'long' } } })), { initialProps: { colors: dark } });

    rerender({ colors: light });
    drawFrame();

    expect(vi.mocked(renderOrderPreview).mock.lastCall?.[0].tagColors).toEqual(light);
  });

  it.each([
    { entry: 'long', held: 'SHORT', label: 'chart.entryPreview.reducesShort' },
    { entry: 'short', held: 'LONG', label: 'chart.entryPreview.reducesLong' },
    { entry: 'long', held: 'LONG', label: null },
    { entry: 'short', held: 'SHORT', label: null },
  ])('announces $label before a $entry click with a $held position open', ({ entry, held, label }) => {
    const { manager, drawFrame } = makeManager();
    const allExecutions = [{ symbol: 'BTCUSDT', side: held, status: 'open' }];
    renderHook(() => useChartRenderPipeline(pipelineProps({
      manager, allExecutions, symbol: 'BTCUSDT', orderPreviewRef: { current: { price: 100, type: entry } },
    })));
    drawFrame();

    expect(vi.mocked(renderOrderPreview).mock.lastCall?.[0].reductionLabel).toBe(label);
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
