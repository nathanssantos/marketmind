import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KeyboardShortcutDispatcher } from '@renderer/components/KeyboardShortcutDispatcher';
import { useChartKeyboardShortcuts, type UseChartKeyboardShortcutsProps } from '../useChartKeyboardShortcuts';

const Chart = ({ isDragging, cancelDrag }: { isDragging: boolean; cancelDrag: () => void }) => {
  useChartKeyboardShortcuts({
    manager: null,
    timeframe: '1h',
    slTpPlacement: { active: false, executionId: null, deactivate: vi.fn() },
    tsPlacementActive: false,
    tsPlacementDeactivate: vi.fn(),
    orderDragHandler: { isDragging, cancelDrag },
    allExecutions: [],
  } as unknown as UseChartKeyboardShortcutsProps);
  return null;
};

describe('Escape with several charts open', () => {
  it('cancels the drag of the chart being dragged, whichever opened last', () => {
    const cancelFirst = vi.fn();
    const cancelSecond = vi.fn();
    render(
      <>
        <KeyboardShortcutDispatcher />
        <Chart isDragging cancelDrag={cancelFirst} />
        <Chart isDragging={false} cancelDrag={cancelSecond} />
      </>,
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(cancelFirst).toHaveBeenCalledTimes(1);
    expect(cancelSecond).not.toHaveBeenCalled();
  });
});
