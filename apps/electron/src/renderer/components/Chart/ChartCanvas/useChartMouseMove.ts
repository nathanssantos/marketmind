import type { Kline } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { Dimensions } from '@renderer/utils/canvas/coordinateSystem';
import { CHART_CONFIG } from '@shared/constants';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useCallback, useEffect, useRef } from 'react';
import { priceScaleLeftOf, timeScaleTopOf } from '../chartScaleEdges';
import {
  LEFT_BUTTON_HELD,
  type DrawingGestures,
  type EntrySide,
  type GridGestures,
  type OrderDragGestures,
  type OrderLineHits,
  type OrderPreview,
  type ScreenPoint,
} from './chartInteractionTypes';
import { processKlineHoverHitTest } from './klineHoverHitTest';
import type { ChartCursor, CursorManager } from './useCursorManager';

type CanvasMouseEvent = React.MouseEvent<HTMLCanvasElement>;

export interface UseChartMouseMoveProps extends OrderLineHits {
  manager: CanvasManager | null;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  klines: Kline[];
  advancedConfig?: ChartAppearanceConfig;
  showVolume: boolean;
  isPanning: boolean;
  mousePositionRef: React.RefObject<ScreenPoint | null>;
  orderPreviewRef: React.RefObject<OrderPreview | null>;
  hoveredOrderIdRef: React.RefObject<string | null>;
  setHoveredKline: (kline: Kline | null, klineIndex?: number) => void;
  orderDragHandler: OrderDragGestures;
  gridInteraction?: GridGestures;
  drawingInteraction?: DrawingGestures;
  cursorManager: CursorManager;
  entrySideOf: (event: CanvasMouseEvent) => EntrySide | null;
  handleMouseMove: (event: CanvasMouseEvent) => void;
}

type DrawingUnderCursor = 'in-progress' | 'hovered' | null;

interface ChartEdges {
  manager: CanvasManager;
  dimensions: Dimensions;
  klines: Kline[];
  advancedConfig?: ChartAppearanceConfig;
}

const cursorOfAreaAt = (x: number, y: number, { manager, dimensions, klines, advancedConfig }: ChartEdges): ChartCursor | null => {
  if (y >= timeScaleTopOf(dimensions)) return 'crosshair';
  if (x >= priceScaleLeftOf(dimensions, advancedConfig)) return 'ns-resize';
  const chartAreaRight = dimensions.chartWidth - (advancedConfig?.rightMargin ?? CHART_CONFIG.CHART_RIGHT_MARGIN);
  const patternAreaRight = manager.indexToX(klines.length - 1) + CHART_CONFIG.PATTERN_EXTENSION_DISTANCE;
  return x < chartAreaRight || x <= patternAreaRight ? 'crosshair' : null;
};

export const useChartMouseMove = ({
  manager,
  canvasRef,
  klines,
  advancedConfig,
  showVolume,
  isPanning,
  mousePositionRef,
  orderPreviewRef,
  hoveredOrderIdRef,
  setHoveredKline,
  getHoveredOrder,
  getClickedOrderId,
  getClickedTicketButton,
  getSLTPAtPosition,
  orderDragHandler,
  gridInteraction,
  drawingInteraction,
  cursorManager,
  entrySideOf,
  handleMouseMove,
}: UseChartMouseMoveProps): ((event: CanvasMouseEvent) => void) => {
  const hoverFrameRef = useRef<number | null>(null);
  const hoverPointRef = useRef<ScreenPoint | null>(null);

  useEffect(() => {
    return () => {
      if (hoverFrameRef.current === null) return;
      cancelAnimationFrame(hoverFrameRef.current);
      hoverFrameRef.current = null;
    };
  }, []);

  const hoverKlineAt = useCallback(({ x, y }: ScreenPoint): void => {
    if (!manager) return;
    processKlineHoverHitTest({ manager, mouseX: x, mouseY: y, klines, advancedConfig, showVolume, setHoveredKline });
  }, [manager, klines, advancedConfig, showVolume, setHoveredKline]);

  const hoverKlineOnNextFrame = useCallback((x: number, y: number): void => {
    hoverPointRef.current = { x, y };
    hoverFrameRef.current ??= requestAnimationFrame(() => {
      hoverFrameRef.current = null;
      if (hoverPointRef.current) hoverKlineAt(hoverPointRef.current);
    });
  }, [hoverKlineAt]);

  const followOrderDrag = useCallback((event: CanvasMouseEvent, y: number): void => {
    if (event.buttons & LEFT_BUTTON_HELD) orderDragHandler.handleMouseMove(y);
    else orderDragHandler.cancelDrag();
  }, [orderDragHandler]);

  const followDrawing = useCallback((x: number, y: number): DrawingUnderCursor => {
    if (!drawingInteraction) return null;
    const isHandled = drawingInteraction.handleMouseMove(x, y);
    const isDrawing = isHandled && drawingInteraction.isDrawing();
    if (isDrawing) mousePositionRef.current = { x, y };
    const drawingCursor = drawingInteraction.getCursor();
    if (drawingCursor) cursorManager.setCursor(drawingCursor);
    if (isDrawing) return 'in-progress';
    if (!isHandled) return null;
    cursorManager.setCursor('grab');
    return 'hovered';
  }, [drawingInteraction, mousePositionRef, cursorManager]);

  const hoverOrderLineAt = useCallback((x: number, y: number, onHoverChange: () => void): boolean => {
    const closeButton = getClickedOrderId(x, y);
    const exit = getSLTPAtPosition(x, y);
    const order = exit ? null : getHoveredOrder(x, y);
    const ticketButton = getClickedTicketButton?.(x, y);

    const orderId = order?.id ?? null;
    if (orderId !== hoveredOrderIdRef.current) {
      hoveredOrderIdRef.current = orderId;
      onHoverChange();
    }

    if (ticketButton || closeButton) cursorManager.setCursor('pointer');
    else if (exit) cursorManager.setCursor('ns-resize');
    else if (order) cursorManager.setCursor(order.id?.startsWith('position-') ? 'pointer' : 'ns-resize');
    else return false;
    return true;
  }, [getClickedOrderId, getSLTPAtPosition, getHoveredOrder, getClickedTicketButton, hoveredOrderIdRef, cursorManager]);

  const previewEntry = useCallback((entrySide: EntrySide | null, y: number, chart: ChartEdges): void => {
    if (entrySide && y < timeScaleTopOf(chart.dimensions)) {
      orderPreviewRef.current = { price: chart.manager.yToPrice(y), type: entrySide };
      chart.manager.markDirty('overlays');
    } else if (orderPreviewRef.current !== null) {
      orderPreviewRef.current = null;
      chart.manager.markDirty('overlays');
    }
  }, [orderPreviewRef]);

  return useCallback((event: CanvasMouseEvent): void => {
    if (!canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (isPanning) {
      handleMouseMove(event);
      mousePositionRef.current = { x, y };
      return;
    }
    if (orderDragHandler.isDragging) {
      followOrderDrag(event, y);
      return;
    }
    if (gridInteraction?.isDrawing()) {
      gridInteraction.handleMouseMove(y);
      return;
    }
    const drawing = followDrawing(x, y);
    if (drawing === 'in-progress' || !manager) return;

    const isOverOrderLine = hoverOrderLineAt(x, y, () => manager.markDirty('overlays'));

    const snap = drawingInteraction?.snapToOHLC(x, y);
    mousePositionRef.current = snap?.snapped ? { x: snap.x, y: snap.y } : { x, y };
    manager.markDirty('overlays');

    const dimensions = manager.getDimensions();
    if (!dimensions) return;
    const chart: ChartEdges = { manager, dimensions, klines, advancedConfig };

    const areaCursor = isOverOrderLine || drawing === 'hovered' ? null : cursorOfAreaAt(x, y, chart);
    if (areaCursor) cursorManager.setCursor(areaCursor);

    previewEntry(entrySideOf(event), y, chart);
    hoverKlineOnNextFrame(x, y);
  }, [
    canvasRef, manager, klines, advancedConfig, isPanning, entrySideOf, mousePositionRef,
    orderDragHandler, gridInteraction, drawingInteraction, cursorManager, handleMouseMove,
    followOrderDrag, followDrawing, hoverOrderLineAt, previewEntry, hoverKlineOnNextFrame,
  ]);
};
