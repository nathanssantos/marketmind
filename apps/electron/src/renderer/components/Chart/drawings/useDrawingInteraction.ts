import type { AnchorHandle, AnchorPoint, Drawing } from '@marketmind/chart-studies';
import { createDrawingResolver, getDrawingAnchors, hitTestDrawings, resolveAnchor, resolveDrawingIndices } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { createDrawingMapper } from '@renderer/utils/canvas/canvasHelpers';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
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
import { useDrawingSnap, type OHLCSnapIndicator } from './useDrawingSnap';

const FREEHAND_MIN_STEP_PX = 3;

type InteractionPhase = 'idle' | 'placing-second' | 'placing-third' | 'drawing-freeform' | 'dragging';

interface UseDrawingInteractionProps {
  manager: CanvasManager | null;
  klines: Kline[];
  symbol: string;
  interval: string;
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
  const resolveRef = useRef(createDrawingResolver());

  useEffect(() => {
    phaseRef.current = 'idle';
    pendingDrawingRef.current = null;
    dragRef.current = null;
  }, [symbol, interval]);

  const getResolvedDrawings = useCallback(
    (): Drawing[] => useDrawingStore.getState().getDrawingsForSymbol(symbol, interval).map((drawing) => resolveRef.current(drawing, klines)),
    [klines, symbol, interval],
  );

  const getDraggedId = useCallback((): string | undefined => dragRef.current?.original.id, []);
  const { lastSnapRef, getCursorPoint, getAnchorPoint, snapToOHLC } = useDrawingSnap({ manager, klines, symbol, interval, getResolvedDrawings, getDraggedId });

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
