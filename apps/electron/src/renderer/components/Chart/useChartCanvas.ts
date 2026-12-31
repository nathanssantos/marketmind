import type { Kline } from '@marketmind/types';
import { usePanActivityStore } from '@renderer/store/panActivityStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type React from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { priceScaleLeftOf } from './chartScaleEdges';
import { isViewportAtEnd } from './startViewport';
import { useCanvasManager } from './useCanvasManager';
import { useLatestRef } from '@renderer/hooks/useLatestRef';
import { useViewportFollowsKlines } from './useViewportFollowsKlines';

const LEFT_EDGE_CHECK_INTERVAL_MS = 50;
const NEAR_LEFT_EDGE_THRESHOLD = 100;
const RIGHT_EDGE_ZONE_START = 0.95;

export interface UseChartCanvasProps {
  klines: Kline[];
  symbol?: string;
  onNearLeftEdge?: () => void;
}

export interface UseChartCanvasReturn {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  manager: CanvasManager | null;
  managerRef: React.RefObject<CanvasManager | null>;
  isPanning: boolean;
  handleMouseDown: (event: React.MouseEvent<HTMLCanvasElement>) => void;
  handleMouseMove: (event: React.MouseEvent<HTMLCanvasElement>) => void;
  handleMouseUp: () => void;
  handleMouseLeave: () => void;
}

export const useChartCanvas = ({ klines, symbol, onNearLeftEdge }: UseChartCanvasProps): UseChartCanvasReturn => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isPanningOnScale, setIsPanningOnScale] = useState(false);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const lastEdgeCheckRef = useRef(0);
  const onNearLeftEdgeRef = useLatestRef(onNearLeftEdge);
  const klineCount = klines.length;
  const klineCountRef = useLatestRef(klineCount);
  const panSessionId = useId();

  const { manager, managerRef } = useCanvasManager(canvasRef, klines);
  const wasAtEndRef = useViewportFollowsKlines({ managerRef, klines, symbol });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();

      const wheelManager = managerRef.current;
      const rect = wheelManager?.getCachedRect();
      if (!wheelManager || !rect) return;

      const mouseX = event.clientX - rect.left;
      const wasAtEnd = wasAtEndRef.current;
      wheelManager.zoom(event.deltaY > 0 ? -1 : 1, mouseX);
      const viewport = wheelManager.getViewport();

      if (wasAtEnd && mouseX >= rect.width * RIGHT_EDGE_ZONE_START) {
        wheelManager.setViewport({ ...viewport, start: klineCount - (viewport.end - viewport.start), end: klineCount });
      } else {
        wasAtEndRef.current = isViewportAtEnd(viewport, klineCount);
      }
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [managerRef, wasAtEndRef, klineCount]);

  const handleMouseDown = useCallback((event: React.MouseEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dimensions = managerRef.current?.getDimensions();
    if (dimensions) {
      const rect = managerRef.current?.getCachedRect() ?? canvas.getBoundingClientRect();
      setIsPanningOnScale(event.clientX - rect.left >= priceScaleLeftOf(dimensions));
    }

    setIsPanning(true);
    lastMousePosRef.current = { x: event.clientX, y: event.clientY };
    usePanActivityStore.getState().beginPan(panSessionId);
  }, [managerRef, panSessionId]);

  const checkEdgesAfterPan = useCallback((pannedManager: CanvasManager): void => {
    const now = Date.now();
    if (now - lastEdgeCheckRef.current <= LEFT_EDGE_CHECK_INTERVAL_MS) return;
    lastEdgeCheckRef.current = now;
    const viewport = pannedManager.getViewport();
    wasAtEndRef.current = isViewportAtEnd(viewport, klineCountRef.current);
    if (viewport.start < NEAR_LEFT_EDGE_THRESHOLD) onNearLeftEdgeRef.current?.();
  }, [wasAtEndRef, klineCountRef, onNearLeftEdgeRef]);

  const handleMouseMove = useCallback((event: React.MouseEvent<HTMLCanvasElement>): void => {
    const pannedManager = managerRef.current;
    if (!isPanning || !lastMousePosRef.current || !pannedManager) return;

    const deltaX = event.clientX - lastMousePosRef.current.x;
    const deltaY = event.clientY - lastMousePosRef.current.y;

    if (isPanningOnScale) {
      pannedManager.zoomVertical(deltaY);
    } else {
      if (deltaX !== 0) {
        pannedManager.pan(deltaX);
        checkEdgesAfterPan(pannedManager);
      }
      if (deltaY !== 0) pannedManager.panVertical(deltaY);
    }
    lastMousePosRef.current = { x: event.clientX, y: event.clientY };
  }, [managerRef, isPanning, isPanningOnScale, checkEdgesAfterPan]);

  const endPan = useCallback((): void => {
    if (managerRef.current) wasAtEndRef.current = isViewportAtEnd(managerRef.current.getViewport(), klineCountRef.current);
    setIsPanning(false);
    setIsPanningOnScale(false);
    lastMousePosRef.current = null;
    usePanActivityStore.getState().endPan(panSessionId);
  }, [managerRef, wasAtEndRef, klineCountRef, panSessionId]);

  useEffect(() => {
    return () => usePanActivityStore.getState().endPan(panSessionId);
  }, [panSessionId]);

  return { canvasRef, manager, managerRef, isPanning, handleMouseDown, handleMouseMove, handleMouseUp: endPan, handleMouseLeave: endPan };
};
