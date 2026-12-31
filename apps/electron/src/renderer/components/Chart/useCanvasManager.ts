import type { Kline } from '@marketmind/types';
import { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import { startViewportOf } from './startViewport';
import { useLatestRef } from '@renderer/hooks/useLatestRef';

const resizeOncePerFrame = (canvas: HTMLCanvasElement, manager: CanvasManager): (() => void) => {
  let resizeFrame: number | null = null;
  const scheduleResize = (): void => {
    resizeFrame ??= requestAnimationFrame(() => {
      resizeFrame = null;
      manager.resize();
    });
  };

  const resizeObserver = new ResizeObserver(scheduleResize);
  if (canvas.parentElement) resizeObserver.observe(canvas.parentElement);
  window.addEventListener('resize', scheduleResize);

  return () => {
    resizeObserver.disconnect();
    window.removeEventListener('resize', scheduleResize);
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
  };
};

interface UseCanvasManagerResult {
  manager: CanvasManager | null;
  managerRef: RefObject<CanvasManager | null>;
}

export const useCanvasManager = (canvasRef: RefObject<HTMLCanvasElement | null>, klines: Kline[]): UseCanvasManagerResult => {
  const managerRef = useRef<CanvasManager | null>(null);
  const [manager, setManager] = useState<CanvasManager | null>(null);
  const klinesRef = useLatestRef(klines);

  useEffect(() => {
    if (!canvasRef.current || managerRef.current) return;

    const newManager = new CanvasManager(canvasRef.current, startViewportOf(klinesRef.current.length));
    newManager.setKlines(klinesRef.current);
    managerRef.current = newManager;
    setManager(newManager);
    const stopResizing = resizeOncePerFrame(canvasRef.current, newManager);

    return () => {
      stopResizing();
      newManager.destroy();
      managerRef.current = null;
      setManager(null);
    };
  }, [canvasRef, klinesRef]);

  return { manager, managerRef };
};
