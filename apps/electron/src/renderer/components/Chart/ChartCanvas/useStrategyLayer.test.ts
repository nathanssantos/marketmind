import type { StrategySignal } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StrategyMark, StrategySignalDraw } from './renderers/renderStrategySignals';

const SIGNAL = { id: 's', strategyId: 'a' } as StrategySignal;
const MARK: StrategyMark = { strategyIds: ['a', 'b'], left: 10, right: 20, top: 30, bottom: 60 };

vi.mock('@renderer/hooks/useStrategyName', () => {
  const nameOf = (strategyId: string) => `name of ${strategyId}`;
  return { useStrategyName: () => nameOf };
});
vi.mock('@renderer/hooks/useStrategySignals', () => {
  const data = { signals: [{ id: 's' }], arming: [] };
  return { useStrategySignals: () => data };
});
vi.mock('./renderers/renderStrategySignals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  renderArmingLevels: vi.fn(),
  renderStrategySignals: (_: unknown, { draws, marks }: { draws: StrategySignalDraw[]; marks: StrategyMark[] }) => {
    draws.push({ signal: SIGNAL, x: 15, y: 50 });
    marks.push(MARK);
  },
}));

import { useStrategyLayer } from './useStrategyLayer';

const manager = {
  getContext: () => ({ save: vi.fn(), restore: vi.fn() }),
  markDirty: vi.fn(),
} as unknown as CanvasManager;
const klines: Kline[] = [];
const colors = {} as ChartThemeColors;
const onSignal = { x: 15, y: 50 };
const canvasOrigin = { x: 100, y: 200 };

const mountLayer = () =>
  renderHook(() =>
    useStrategyLayer({ panelId: 'p', symbol: 'BTCUSDT', timeframe: '15m', marketType: 'FUTURES', visible: true, manager, klines, colors }),
  ).result;

describe('useStrategyLayer hover', () => {
  let layer: ReturnType<typeof mountLayer>;

  beforeEach(() => {
    layer = mountLayer();
    act(() => layer.current.render());
  });

  it('names every strategy of the candle, anchored on the screen', () => {
    act(() => layer.current.hoverAt(onSignal, canvasOrigin));
    expect(layer.current.hovered).toEqual({
      label: 'name of a\nname of b',
      anchor: { x: 110, y: 230, width: 10, height: 30 },
    });
  });

  it('keeps the same tooltip while the pointer moves inside the mark', () => {
    act(() => layer.current.hoverAt(onSignal, canvasOrigin));
    const first = layer.current.hovered;
    act(() => layer.current.hoverAt({ x: 16, y: 55 }, canvasOrigin));
    expect(layer.current.hovered).toBe(first);
  });

  it.each([{ point: { x: 500, y: 500 } }, { point: null }])('hides when the pointer leaves ($point)', ({ point }) => {
    act(() => layer.current.hoverAt(onSignal, canvasOrigin));
    act(() => layer.current.hoverAt(point, canvasOrigin));
    expect(layer.current.hovered).toBeNull();
  });

  it('gives way to the details when the signal is clicked', () => {
    act(() => layer.current.hoverAt(onSignal, canvasOrigin));
    act(() => { layer.current.openSignalAt(onSignal, onSignal); });
    expect(layer.current.hovered).toBeNull();
    expect(layer.current.selected?.signal).toBe(SIGNAL);
  });
});
