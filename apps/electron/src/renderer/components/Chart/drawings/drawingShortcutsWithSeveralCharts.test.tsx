import type { Drawing } from '@marketmind/chart-studies';
import { KeyboardShortcutDispatcher } from '@renderer/components/KeyboardShortcutDispatcher';
import { setDrawingClipboard, useDrawingStore } from '@renderer/store/drawingStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useChartKeyboardShortcuts, type UseChartKeyboardShortcutsProps } from '../ChartCanvas/useChartKeyboardShortcuts';
import { useDrawingHistoryShortcuts } from './useDrawingHistoryShortcuts';

const IS_MAC = /Mac|iPad|iPhone/.test(navigator.platform);
const INTERVALS = ['15m', '1h', '4h'];

const Chart = ({ interval }: { interval: string }) => {
  useDrawingHistoryShortcuts({ symbol: 'B', interval, panelId: interval });
  useChartKeyboardShortcuts({
    manager: null, symbol: 'B', panelId: interval, timeframe: interval,
    slTpPlacement: { active: false, executionId: null, deactivate: vi.fn() },
    tsPlacementActive: false, tsPlacementDeactivate: vi.fn(),
    orderDragHandler: { isDragging: false, cancelDrag: vi.fn() }, allExecutions: [],
  } as unknown as UseChartKeyboardShortcutsProps);
  return null;
};

const store = () => useDrawingStore.getState();
const lineOn = (interval: string): Drawing => ({
  id: `line-${interval}`, type: 'line', symbol: 'B', interval, createdAt: 1, updatedAt: 1, visible: true, locked: false, zIndex: 0,
  startIndex: 1, startPrice: 1, endIndex: 2, endPrice: 2,
}) as Drawing;
const counts = (): number[] => INTERVALS.map((interval) => store().getDrawingsForSymbol('B', interval).length);
const focus = (panelId: string): void => act(() => useLayoutStore.getState().setFocusedPanel(panelId));
const press = (key: string, shiftKey = false): void => {
  const isCommand = key.length === 1;
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, metaKey: isCommand && IS_MAC, ctrlKey: isCommand && !IS_MAC }));
  });
};

describe.each(INTERVALS)('drawing shortcuts used on the %s chart with three charts open', (interval) => {
  const position = INTERVALS.indexOf(interval);
  const onlyHere = (here: number, others: number): number[] => INTERVALS.map((_, i) => (i === position ? here : others));

  beforeEach(() => {
    store().clearHistory();
    store().clearAll();
    setDrawingClipboard(null);
    useLayoutStore.getState().setFocusedPanel(null);
    render(<><KeyboardShortcutDispatcher />{INTERVALS.map((each) => <Chart key={each} interval={each} />)}</>);
    act(() => { for (const each of INTERVALS) store().addDrawing(lineOn(each)); });
    focus(interval);
  });

  it('undoes and redoes there', () => {
    press('z');
    expect(counts()).toEqual(onlyHere(0, 1));
    press('z', true);
    expect(counts()).toEqual([1, 1, 1]);
  });

  it('keeps undoing there after a click on a panel that is not a chart', () => {
    focus('ticket');
    press('z');
    expect(counts()).toEqual(onlyHere(0, 1));
  });

  it.each(['Delete', 'Backspace'])('removes the drawing selected there with %s', (key) => {
    act(() => store().selectDrawing(`line-${interval}`));
    press(key);
    expect(counts()).toEqual(onlyHere(0, 1));
  });

  it('copies there and pastes on the chart focused next', () => {
    act(() => store().selectDrawing(`line-${interval}`));
    press('c');
    const next = INTERVALS[(position + 1) % INTERVALS.length]!;
    focus(next);
    press('v');
    expect(counts()).toEqual(INTERVALS.map((each) => (each === next ? 2 : 1)));
  });
});
