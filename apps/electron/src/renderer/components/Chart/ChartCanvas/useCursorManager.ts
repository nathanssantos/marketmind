import { useCallback, useRef } from 'react';

export type ChartCursor = 'crosshair' | 'ns-resize' | 'grab' | 'grabbing' | 'pointer';

export interface CursorManager {
  getCursor: () => ChartCursor;
  setCursor: (cursor: ChartCursor) => void;
}

export const useCursorManager = (canvasRef: React.RefObject<HTMLCanvasElement | null>): CursorManager => {
  const cursorRef = useRef<ChartCursor>('crosshair');

  const getCursor = useCallback(() => cursorRef.current, []);

  const setCursor = useCallback((newCursor: ChartCursor) => {
    if (cursorRef.current === newCursor) return;
    cursorRef.current = newCursor;
    if (canvasRef.current) canvasRef.current.style.cursor = newCursor;
  }, [canvasRef]);

  return { getCursor, setCursor };
};
