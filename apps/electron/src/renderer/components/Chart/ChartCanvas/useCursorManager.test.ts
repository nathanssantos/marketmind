import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useCursorManager } from './useCursorManager';

describe('useCursorManager', () => {
  it('should return crosshair as default cursor', () => {
    const canvasRef = { current: null };
    const { result } = renderHook(() => useCursorManager(canvasRef));

    expect(result.current.getCursor()).toBe('crosshair');
  });

  it('should update cursor when setCursor is called', () => {
    const canvasRef = { current: null };
    const { result } = renderHook(() => useCursorManager(canvasRef));

    act(() => {
      result.current.setCursor('pointer');
    });

    expect(result.current.getCursor()).toBe('pointer');
  });

  it('should update canvas style when canvas element exists', () => {
    const mockCanvas = document.createElement('canvas');
    const canvasRef = { current: mockCanvas };
    const { result } = renderHook(() => useCursorManager(canvasRef));

    act(() => {
      result.current.setCursor('grab');
    });

    expect(mockCanvas.style.cursor).toBe('grab');
    expect(result.current.getCursor()).toBe('grab');
  });

  it('should not update if cursor is the same', () => {
    const mockCanvas = document.createElement('canvas');
    mockCanvas.style.cursor = 'crosshair';
    const canvasRef = { current: mockCanvas };
    const { result } = renderHook(() => useCursorManager(canvasRef));

    act(() => {
      result.current.setCursor('crosshair');
    });

    expect(mockCanvas.style.cursor).toBe('crosshair');
  });
});
