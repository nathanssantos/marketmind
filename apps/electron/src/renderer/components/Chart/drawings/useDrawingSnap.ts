import type { AnchorPoint, Drawing } from '@marketmind/chart-studies';
import { klineTimeAt } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { createDrawingMapper } from '@renderer/utils/canvas/canvasHelpers';
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { getHandlePoints, type HandlePoint } from './drawingHandles';
import { useOHLCMagnet } from './useOHLCMagnet';

const DRAWING_HANDLE_SNAP_PIXEL_THRESHOLD = 12;
const HANDLE_BIAS_PX = 4;
const BAR_CENTER_OFFSET = 0.5;

export interface OHLCSnapIndicator {
  x: number;
  y: number;
  ohlcType: 'open' | 'high' | 'low' | 'close' | 'handle';
}

interface MagnetTarget extends HandlePoint {
  ohlcType: OHLCSnapIndicator['ohlcType'];
}

const ORIGIN: AnchorPoint = { index: 0, price: 0 };

interface UseDrawingSnapProps {
  manager: CanvasManager | null;
  klines: Kline[];
  symbol: string;
  interval: string;
  getResolvedDrawings: () => Drawing[];
  getDraggedId: () => string | undefined;
}

interface UseDrawingSnapResult {
  lastSnapRef: RefObject<OHLCSnapIndicator | null>;
  getCursorPoint: (x: number, y: number) => AnchorPoint;
  getAnchorPoint: (x: number, y: number) => AnchorPoint;
  snapToOHLC: (x: number, y: number) => { x: number; y: number; snapped: boolean };
}

export const useDrawingSnap = ({ manager, klines, symbol, interval, getResolvedDrawings, getDraggedId }: UseDrawingSnapProps): UseDrawingSnapResult => {
  const lastSnapRef = useRef<OHLCSnapIndicator | null>(null);
  const bypassMagnetRef = useRef(false);

  useEffect(() => {
    const dropMagnet = (): void => {
      bypassMagnetRef.current = false;
      lastSnapRef.current = null;
    };
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey) bypassMagnetRef.current = true;
    };
    const handleKeyUp = (e: KeyboardEvent): void => {
      if (!e.metaKey && !e.ctrlKey) dropMagnet();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', dropMagnet);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', dropMagnet);
    };
  }, []);

  useEffect(() => {
    lastSnapRef.current = null;
  }, [symbol, interval]);

  const magnetEnabled = useDrawingStore(s => s.magnetEnabled);
  const { snap } = useOHLCMagnet({ manager, klines, enabled: magnetEnabled });

  const findHandleSnap = useCallback((x: number, y: number): { point: HandlePoint; distance: number } | null => {
    if (!manager || !useDrawingStore.getState().magnetEnabled) return null;

    const mapper = createDrawingMapper(manager);
    const draggedId = getDraggedId();
    let nearest: { point: HandlePoint; distance: number } | null = null;

    for (const drawing of getResolvedDrawings()) {
      if (!drawing.visible || drawing.id === draggedId) continue;
      for (const point of getHandlePoints(drawing, mapper)) {
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance < (nearest?.distance ?? DRAWING_HANDLE_SNAP_PIXEL_THRESHOLD)) nearest = { point, distance };
      }
    }
    return nearest;
  }, [manager, getResolvedDrawings, getDraggedId]);

  const findMagnetTarget = useCallback((x: number, y: number): MagnetTarget | null => {
    if (!manager || bypassMagnetRef.current) return null;

    const handleSnap = findHandleSnap(x, y);
    const candle = snap(x, y);
    const candleDistance = candle.snapped ? candle.distance : Infinity;

    if (handleSnap && handleSnap.distance - HANDLE_BIAS_PX <= candleDistance) {
      return { ...handleSnap.point, ohlcType: 'handle' };
    }
    if (!candle.snapped || !candle.ohlcType) return null;
    return {
      x: manager.indexToCenterX(candle.snappedIndex),
      y: manager.priceToY(candle.snappedPrice),
      index: candle.snappedIndex,
      price: candle.snappedPrice,
      ohlcType: candle.ohlcType,
    };
  }, [manager, snap, findHandleSnap]);

  const getCursorPoint = useCallback((x: number, y: number): AnchorPoint => {
    const viewport = manager?.getViewport();
    const dimensions = manager?.getDimensions();
    if (!manager || !viewport || !dimensions) return ORIGIN;
    const index = viewport.start + (x / dimensions.chartWidth) * (viewport.end - viewport.start) - BAR_CENTER_OFFSET;
    return { index, price: manager.yToPrice(y), time: klineTimeAt(klines, index) };
  }, [manager, klines]);

  const getAnchorPoint = useCallback((x: number, y: number): AnchorPoint => {
    const target = findMagnetTarget(x, y);
    if (target) return { index: target.index, price: target.price, time: target.time ?? klineTimeAt(klines, target.index) };

    const cursor = getCursorPoint(x, y);
    if (bypassMagnetRef.current) return cursor;
    const index = Math.round(cursor.index);
    return { index, price: cursor.price, time: klineTimeAt(klines, index) };
  }, [klines, findMagnetTarget, getCursorPoint]);

  const snapToOHLC = useCallback((x: number, y: number): { x: number; y: number; snapped: boolean } => {
    const target = findMagnetTarget(x, y);
    lastSnapRef.current = target && { x: target.x, y: target.y, ohlcType: target.ohlcType };
    return target ? { x: target.x, y: target.y, snapped: true } : { x, y, snapped: false };
  }, [findMagnetTarget]);

  return { lastSnapRef, getCursorPoint, getAnchorPoint, snapToOHLC };
};
