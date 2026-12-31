import type { Order, TradingSetup } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { getOrderId, isOrderActive, isOrderPending } from '@marketmind/utils';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { ORDER_LINE_LAYOUT } from '@shared/constants';
import type { RefObject } from 'react';
import { useMemo, useRef } from 'react';
import { chartOrderOf } from './executionToOrder';
import {
  getClickedOrderId as clickedOrderIdAt,
  getClickedPositionActions as clickedPositionActionsAt,
  getHoveredOrder as orderAt,
  getOrderAtPosition as clickableOrderAt,
  getSLTPAtPosition as exitAt,
  getSlTpButtonAtPosition as slTpButtonAt,
  partsOfTopTagAt,
  type ExitButton,
  type GrabbedExit,
  type PositionActionsAnchor,
} from './orderLineHitTest';
import type { BackendExecution, ExecutionOrder, PartOfTag, TrailingStopLine } from './orderLineTypes';
import { isLoadingSince, orderFlashAlpha } from './orderMarks';
import { groupActivePositions } from './positionGrouping';
import { noClickableAreas, type ClickableAreas, type RenderContext } from './renderContext';
import { renderLiquidationLines } from './renderLiquidationLines';
import { renderHoveredPendingOrder, renderPendingOrders } from './renderPendingOrders';
import { renderPendingSetups } from './renderPendingSetups';
import { renderHoveredPosition, renderPositions } from './renderPositions';
import { renderPriceTags } from './renderPriceTags';
import { renderPositionSLTP } from './renderSLTP';
import { renderTrailingStops } from './renderTrailingStops';
import { peekPriceTagBufferSize } from './utils/priceTagBuffer';

const BREAKEVEN_TAKER_RATE = 0.0004;
const FALLBACK_TAG_BACKGROUND = 'rgba(26, 32, 44, 0.95)';
const FALLBACK_TAG_TEXT = '#ffffff';
const CURRENT_PRICE_TAG_HEIGHT = ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.TIMER_HEIGHT;
const CURRENT_PRICE_TAG_CENTER_OFFSET = (CURRENT_PRICE_TAG_HEIGHT - ORDER_LINE_LAYOUT.LABEL_HEIGHT) / 2;

export interface UseOrderLinesRendererParams {
  manager: CanvasManager | null;
  hasTradingEnabled: boolean;
  hoveredOrderIdRef: RefObject<string | null>;
  executions?: BackendExecution[];
  pendingSetupsRef?: RefObject<TradingSetup[]>;
  showProfitLossAreas?: boolean;
  orderLoadingMapRef?: RefObject<Map<string, number>>;
  orderFlashMapRef?: RefObject<Map<string, number>>;
  trailingStopLines?: TrailingStopLine[];
  draggedOrderIdRef?: RefObject<string | null>;
  colors?: ChartThemeColors;
  stackPriceTags?: boolean;
  showBreakevenLines?: boolean;
}

export interface OrderLinesRenderer {
  renderOrderLines: () => boolean;
  forgetClickableAreas: () => void;
  getClickedOrderId: (x: number, y: number) => string | null;
  getClickedPositionActions: (x: number, y: number) => PositionActionsAnchor | null;
  getOrderAtPosition: (x: number, y: number) => Order | null;
  getHoveredOrder: (x: number, y: number) => Order | null;
  getSLTPAtPosition: (x: number, y: number) => GrabbedExit | null;
  getSlTpButtonAtPosition: (x: number, y: number) => ExitButton | null;
}

const NO_EXECUTIONS: BackendExecution[] = [];
const NO_TRAILING_STOPS: TrailingStopLine[] = [];

export const useOrderLinesRenderer = ({
  manager,
  hasTradingEnabled,
  hoveredOrderIdRef,
  executions = NO_EXECUTIONS,
  pendingSetupsRef,
  showProfitLossAreas = true,
  orderLoadingMapRef,
  orderFlashMapRef,
  trailingStopLines = NO_TRAILING_STOPS,
  draggedOrderIdRef,
  colors,
  stackPriceTags = true,
  showBreakevenLines = false,
}: UseOrderLinesRendererParams): OrderLinesRenderer => {
  const activeOrders = useMemo(
    (): ExecutionOrder[] => executions.filter(({ status }) => status === 'open' || status === 'pending').map(chartOrderOf),
    [executions],
  );

  const clickableAreasRef = useRef<ClickableAreas>(noClickableAreas());

  const forgetClickableAreas = (): void => {
    clickableAreasRef.current = noClickableAreas();
  };

  const createRenderContext = (chart: CanvasManager): RenderContext | null => {
    const ctx = chart.getContext();
    const dimensions = chart.getDimensions();
    const klines = chart.getKlines();
    const lastKline = klines.at(-1);
    if (!ctx || !dimensions || !lastKline) return null;

    const { chartWidth, chartHeight } = dimensions;
    const currentPrice = getKlineClose(lastKline);
    const currentPriceY = chart.priceToY(currentPrice);
    const isCurrentPriceVisible = currentPriceY >= 0 && currentPriceY <= chartHeight;
    const now = performance.now();
    const textColor = colors?.text ?? FALLBACK_TAG_TEXT;

    const rc: RenderContext = {
      ...clickableAreasRef.current,
      ctx,
      manager: chart,
      chartWidth,
      chartHeight,
      klines,
      currentPrice,
      now,
      isOrderLoading: (orderId) => isLoadingSince(orderLoadingMapRef?.current.get(orderId)),
      getFlashAlpha: (orderId) => {
        const alpha = orderFlashAlpha(orderId, now, orderFlashMapRef?.current);
        if (alpha > 0) rc.needsAnimation = true;
        return alpha;
      },
      priceTags: [],
      needsAnimation: false,
      showProfitLossAreas,
      infoTagBg: colors?.background ?? FALLBACK_TAG_BACKGROUND,
      infoTagText: textColor,
      currentPriceTag: stackPriceTags && isCurrentPriceVisible
        ? { y: currentPriceY + CURRENT_PRICE_TAG_CENTER_OFFSET, height: CURRENT_PRICE_TAG_HEIGHT }
        : null,
      stackPriceTags,
      showBreakevenLines,
      breakevenTakerRate: BREAKEVEN_TAKER_RATE,
      breakevenLineColor: textColor,
    };
    return rc;
  };

  const renderOrderLines = (): boolean => {
    forgetClickableAreas();
    if (!manager) return false;

    const pendingSetups = pendingSetupsRef?.current ?? [];
    const hasSomethingToDraw = activeOrders.length > 0
      || pendingSetups.some(({ visible }) => visible)
      || peekPriceTagBufferSize(manager) > 0;
    if (!hasSomethingToDraw) return false;

    const rc = createRenderContext(manager);
    if (!rc) return false;

    const hoveredOrderId = hoveredOrderIdRef.current;
    const pendingOrders = activeOrders.filter(isOrderPending);
    const hoveredPendingOrder = hoveredOrderId ? pendingOrders.find((order) => getOrderId(order) === hoveredOrderId) : undefined;
    const positions = groupActivePositions(activeOrders.filter(isOrderActive), rc.currentPrice);
    const hoveredPosition = hoveredOrderId ? positions.find(({ orderIds }) => orderIds.includes(hoveredOrderId)) : undefined;

    rc.ctx.save();
    rc.ctx.beginPath();
    rc.ctx.rect(0, 0, rc.chartWidth, rc.chartHeight);
    rc.ctx.clip();

    renderPendingOrders(rc, hoveredPendingOrder ? pendingOrders.filter((order) => getOrderId(order) !== hoveredOrderId) : pendingOrders);
    renderPositions(rc, hoveredPosition ? positions.filter((position) => position !== hoveredPosition) : positions);

    const isHoveredOrderDragged = hoveredPendingOrder && draggedOrderIdRef?.current === getOrderId(hoveredPendingOrder);
    if (hoveredPendingOrder && !isHoveredOrderDragged) renderHoveredPendingOrder(rc, hoveredPendingOrder);
    if (hoveredPosition) renderHoveredPosition(rc, hoveredPosition);

    renderPositionSLTP(rc, positions);
    renderPendingSetups(rc, pendingSetups);

    rc.ctx.restore();

    renderTrailingStops(rc, trailingStopLines);
    renderLiquidationLines(rc, positions);
    renderPriceTags(rc);

    return rc.needsAnimation;
  };

  const onTopAt = <T,>(x: number, y: number, parts: PartOfTag<T>[]): PartOfTag<T>[] =>
    partsOfTopTagAt(x, y, clickableAreasRef.current.tagsInDrawOrder, parts);

  const getClickedOrderId = (x: number, y: number): string | null => {
    const { tsCloseButtons, sltpCloseButtons, closeButtons } = clickableAreasRef.current;
    return clickedOrderIdAt(x, y, onTopAt(x, y, tsCloseButtons), onTopAt(x, y, sltpCloseButtons), onTopAt(x, y, closeButtons));
  };

  const getClickedPositionActions = (x: number, y: number): PositionActionsAnchor | null =>
    clickedPositionActionsAt(x, y, onTopAt(x, y, clickableAreasRef.current.actionsButtons));

  const getHoveredOrder = (x: number, y: number): Order | null =>
    orderAt(x, y, onTopAt(x, y, clickableAreasRef.current.orderHitboxes));

  const getOrderAtPosition = (x: number, y: number): Order | null =>
    clickableOrderAt(x, y, manager, hasTradingEnabled, onTopAt(x, y, clickableAreasRef.current.orderHitboxes));

  const getSLTPAtPosition = (x: number, y: number): GrabbedExit | null =>
    exitAt(x, y, onTopAt(x, y, clickableAreasRef.current.sltpHitboxes));

  const getSlTpButtonAtPosition = (x: number, y: number): ExitButton | null =>
    slTpButtonAt(x, y, onTopAt(x, y, clickableAreasRef.current.slTpButtonHitboxes));

  return { renderOrderLines, forgetClickableAreas, getClickedOrderId, getClickedPositionActions, getOrderAtPosition, getHoveredOrder, getSLTPAtPosition, getSlTpButtonAtPosition };
};
