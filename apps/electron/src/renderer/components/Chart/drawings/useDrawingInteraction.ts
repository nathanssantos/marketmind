import type { AnchorHandle, AnchorPoint, Drawing } from '@marketmind/chart-studies';
import { createDrawingResolver, getDrawingAnchors, hitTestDrawings, klineTimeAt, resolveAnchor, resolveDrawingIndices } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { createDrawingMapper } from '@renderer/utils/canvas/canvasHelpers';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { getHandlePoints, type HandlePoint } from './drawingHandles';
import {
  dragDrawing,
  extendDrawing,
  isEmptyDrawing,
  isFreehandType,
  isSingleClickType,
  isThreePointType,
  placeThirdPoint,
  startDrawing,
} from './drawingGestures';
import type { ChartCursor } from '../ChartCanvas/useCursorManager';
import { useOHLCMagnet } from './useOHLCMagnet';

const DRAWING_HANDLE_SNAP_PIXEL_THRESHOLD = 12;
const HANDLE_BIAS_PX = 4;
const FREEHAND_MIN_STEP_PX = 3;
const BAR_CENTER_OFFSET = 0.5;

type InteractionPhase = 'idle' | 'placing-second' | 'placing-third' | 'drawing-freeform' | 'dragging';

interface UseDrawingInteractionProps {
  manager: CanvasManager | null;
  klines: Kline[];
  symbol: string;
  interval: string;
}

export interface OHLCSnapIndicator {
  x: number;
  y: number;
  ohlcType: 'open' | 'high' | 'low' | 'close' | 'handle';
}

interface CancelInteractionOptions {
  revert?: boolean;
}

export interface UseDrawingInteractionResult {
  handleMouseDown: (x: number, y: number) => boolean;
  handleMouseMove: (x: number, y: number) => boolean;
  handleMouseUp: (x: number, y: number) => boolean;
  cancelInteraction: (options?: CancelInteractionOptions) => boolean;
  isDrawing: () => boolean;
  getCursor: () => ChartCursor | null;
  pendingDrawingRef: React.RefObject<Drawing | null>;
  lastSnapRef: React.RefObject<OHLCSnapIndicator | null>;
  snapToOHLC: (x: number, y: number) => { x: number; y: number; snapped: boolean };
}

interface DragState {
  gesture: string;
  original: Drawing;
  handle: AnchorHandle | null;
  from: AnchorPoint;
}

interface MagnetTarget extends HandlePoint {
  ohlcType: OHLCSnapIndicator['ohlcType'];
}

const ORIGIN: AnchorPoint = { index: 0, price: 0 };

let nextGestureId = 1;

export const useDrawingInteraction = ({
  manager,
  klines,
  symbol,
  interval,
}: UseDrawingInteractionProps): UseDrawingInteractionResult => {
  const phaseRef = useRef<InteractionPhase>('idle');
  const pendingDrawingRef = useRef<Drawing | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const lastSnapRef = useRef<OHLCSnapIndicator | null>(null);
  const bypassMagnetRef = useRef(false);
  const resolveRef = useRef(createDrawingResolver());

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
    phaseRef.current = 'idle';
    pendingDrawingRef.current = null;
    dragRef.current = null;
    lastSnapRef.current = null;
  }, [symbol, interval]);

  const magnetEnabled = useDrawingStore(s => s.magnetEnabled);
  const { snap } = useOHLCMagnet({ manager, klines, enabled: magnetEnabled });

  const getResolvedDrawings = useCallback(
    (): Drawing[] => useDrawingStore.getState().getDrawingsForSymbol(symbol, interval).map((drawing) => resolveRef.current(drawing, klines)),
    [klines, symbol, interval],
  );

  const findHandleSnap = useCallback((x: number, y: number): { point: HandlePoint; distance: number } | null => {
    if (!manager || !useDrawingStore.getState().magnetEnabled) return null;

    const mapper = createDrawingMapper(manager);
    const draggedId = dragRef.current?.original.id;
    let nearest: { point: HandlePoint; distance: number } | null = null;

    for (const drawing of getResolvedDrawings()) {
      if (!drawing.visible || drawing.id === draggedId) continue;
      for (const point of getHandlePoints(drawing, mapper)) {
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance < (nearest?.distance ?? DRAWING_HANDLE_SNAP_PIXEL_THRESHOLD)) nearest = { point, distance };
      }
    }
    return nearest;
  }, [manager, getResolvedDrawings]);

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

  const finishPlacement = useCallback((drawing: Drawing | null): void => {
    const store = useDrawingStore.getState();
    if (drawing) store.addDrawing(drawing);
    else store.setActiveTool(null);
    pendingDrawingRef.current = null;
    phaseRef.current = 'idle';
    manager?.markDirty('overlays');
  }, [manager]);

  const selectOrGrab = useCallback((x: number, y: number, target: CanvasManager): boolean => {
    const store = useDrawingStore.getState();
    const { selectedDrawingId } = store;
    const drawings = getResolvedDrawings();
    const hit = hitTestDrawings(x, y, drawings, createDrawingMapper(target), selectedDrawingId);

    if (!hit) {
      if (selectedDrawingId) store.selectDrawing(null);
      return false;
    }

    const wasSelected = hit.drawingId === selectedDrawingId;
    if (!wasSelected) store.selectDrawing(hit.drawingId);

    const original = drawings.find(({ id }) => id === hit.drawingId);
    const handle = hit.handleType === 'body' ? null : hit.handleType;
    const canGrab = original !== undefined && !original.locked && (handle !== null || (wasSelected && original.type !== 'fibonacci'));
    if (!canGrab) return true;

    dragRef.current = { gesture: `drag-${nextGestureId++}`, original, handle, from: getAnchorPoint(x, y) };
    phaseRef.current = 'dragging';
    return true;
  }, [getResolvedDrawings, getAnchorPoint]);

  const handleMouseDown = useCallback((x: number, y: number): boolean => {
    if (!manager) return false;

    const store = useDrawingStore.getState();
    const { activeTool } = store;
    if (!activeTool) return selectOrGrab(x, y, manager);

    const point = isFreehandType(activeTool) ? getCursorPoint(x, y) : getAnchorPoint(x, y);
    const pending = pendingDrawingRef.current;

    if (phaseRef.current === 'placing-third' && pending) {
      const drawing = placeThirdPoint(pending, point);
      finishPlacement(drawing);
      store.selectDrawing(drawing.id);
      return true;
    }

    const drawing = startDrawing({ type: activeTool, symbol, interval, point });
    if (isSingleClickType(activeTool)) {
      finishPlacement(drawing);
      if (activeTool === 'text') store.selectDrawing(drawing.id);
      return true;
    }

    pendingDrawingRef.current = drawing;
    phaseRef.current = isFreehandType(activeTool) ? 'drawing-freeform' : 'placing-second';
    return true;
  }, [manager, symbol, interval, selectOrGrab, getCursorPoint, getAnchorPoint, finishPlacement]);

  const extendFreehand = useCallback((pending: Drawing, x: number, y: number, target: CanvasManager): Drawing => {
    const last = getDrawingAnchors(pending).at(-1);
    const isTooClose = last && Math.hypot(x - target.indexToCenterX(last.index), y - target.priceToY(last.price)) < FREEHAND_MIN_STEP_PX;
    if (isTooClose) return pending;
    return extendDrawing(pending, getCursorPoint(x, y));
  }, [getCursorPoint]);

  const handleMouseMove = useCallback((x: number, y: number): boolean => {
    if (!manager) return false;

    const pending = pendingDrawingRef.current;
    const drag = dragRef.current;

    if (phaseRef.current === 'dragging' && drag) {
      const moved = dragDrawing({
        original: resolveDrawingIndices(drag.original, klines),
        handle: drag.handle,
        from: resolveAnchor(drag.from, klines),
        to: getAnchorPoint(x, y),
        klines,
      });
      useDrawingStore.getState().updateDrawing(moved.id, moved, { gesture: drag.gesture });
      manager.markDirty('overlays');
      return true;
    }

    if (pending) {
      if (phaseRef.current === 'drawing-freeform') pendingDrawingRef.current = extendFreehand(pending, x, y, manager);
      else if (phaseRef.current === 'placing-third') pendingDrawingRef.current = placeThirdPoint(pending, getAnchorPoint(x, y));
      else pendingDrawingRef.current = extendDrawing(pending, getAnchorPoint(x, y));
      manager.markDirty('overlays');
      return true;
    }

    const { activeTool, selectedDrawingId } = useDrawingStore.getState();
    if (activeTool) return false;
    return hitTestDrawings(x, y, getResolvedDrawings(), createDrawingMapper(manager), selectedDrawingId) !== null;
  }, [manager, klines, getAnchorPoint, extendFreehand, getResolvedDrawings]);

  const handleMouseUp = useCallback((x: number, y: number): boolean => {
    if (phaseRef.current === 'dragging') {
      dragRef.current = null;
      phaseRef.current = 'idle';
      return true;
    }

    const pending = pendingDrawingRef.current;
    if (!pending || phaseRef.current === 'placing-third') return false;

    const drawing = phaseRef.current === 'drawing-freeform' ? pending : extendDrawing(pending, getAnchorPoint(x, y));
    if (isEmptyDrawing(drawing)) {
      finishPlacement(null);
      return true;
    }
    if (isThreePointType(drawing.type)) {
      pendingDrawingRef.current = drawing;
      phaseRef.current = 'placing-third';
      return true;
    }
    finishPlacement(drawing);
    return true;
  }, [getAnchorPoint, finishPlacement]);

  const cancelInteraction = useCallback(({ revert = false }: CancelInteractionOptions = {}): boolean => {
    if (phaseRef.current === 'idle') return false;

    const drag = dragRef.current;
    if (drag && revert) useDrawingStore.getState().cancelGesture(drag.gesture, drag.original);
    dragRef.current = null;
    pendingDrawingRef.current = null;
    phaseRef.current = 'idle';
    manager?.markDirty('overlays');
    return true;
  }, [manager]);

  const isDrawing = useCallback((): boolean => phaseRef.current !== 'idle', []);

  const getCursor = useCallback((): ChartCursor | null => {
    if (useDrawingStore.getState().activeTool) return 'crosshair';
    return phaseRef.current === 'dragging' ? 'grabbing' : null;
  }, []);

  const snapToOHLC = useCallback((x: number, y: number): { x: number; y: number; snapped: boolean } => {
    const target = findMagnetTarget(x, y);
    lastSnapRef.current = target && { x: target.x, y: target.y, ohlcType: target.ohlcType };
    return target ? { x: target.x, y: target.y, snapped: true } : { x, y, snapped: false };
  }, [findMagnetTarget]);

  return {
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    cancelInteraction,
    isDrawing,
    getCursor,
    pendingDrawingRef,
    lastSnapRef,
    snapToOHLC,
  };
};
