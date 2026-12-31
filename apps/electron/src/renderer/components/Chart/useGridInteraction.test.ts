import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useGridOrderStore } from '@renderer/store/gridOrderStore';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGridInteraction } from './useGridInteraction';

const manager = {
  getDimensions: () => ({ width: 800, height: 600, chartWidth: 728, chartHeight: 575 }),
  markDirty: vi.fn(),
} as unknown as CanvasManager;

describe('useGridInteraction', () => {
  beforeEach(() => useGridOrderStore.getState().resetDrawing());

  it('knows the grid is being drawn right after the press, without a new render', () => {
    const { result } = renderHook(() =>
      useGridInteraction({ manager, enabled: true, getSnappedPrice: (y) => ({ price: y, snapped: false }), onGridConfirm: vi.fn() }));
    const grid = result.current;
    expect(grid.isDrawing()).toBe(false);

    grid.handleMouseDown(100, 100);
    expect(grid.isDrawing()).toBe(true);

    grid.handleMouseUp();
    expect(grid.isDrawing()).toBe(false);
  });
});
