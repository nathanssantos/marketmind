import type { Order, TradingSetup } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { getKlineClose, getOrderId, isOrderActive, isOrderPending } from '@shared/utils';
import { ORDER_LINE_ANIMATION } from '@shared/constants';
import type { RefObject } from 'react';
import { useMemo, useRef } from 'react';
import { useOrderFlashStore } from '@renderer/store/orderFlashStore';

import type {
  BackendExecution,
  OrderCloseButton,
  OrderHitbox,
  PartOfTag,
  PositionActionsButton,
  ScreenBox,
  SLTPHitbox,
  SLTPCloseButton,
  SlTpButtonHitbox,
  TrailingStopCloseButton,
  TrailingStopLine,
  GroupedPosition,
} from './orderLineTypes';
import {
  getClickedOrderId as hitTestGetClickedOrderId,
  getClickedPositionActions as hitTestGetClickedPositionActions,
  getOrderAtPosition as hitTestGetOrderAtPosition,
  getHoveredOrder as hitTestGetHoveredOrder,
  getSLTPAtPosition as hitTestGetSLTPAtPosition,
  getSlTpButtonAtPosition as hitTestGetSlTpButtonAtPosition,
  partsOfTopTagAt,
} from './orderLineHitTest';
import { costsOfExecution } from './netResultAtPrice';
import type { RenderContext } from './orderLineRenderSections';
import {
  groupActivePositions,
  renderPendingOrders,
  renderHoveredPendingOrder,
  renderPositions,
  renderHoveredPosition,
  renderPositionSLTP,
  renderPendingSetups,
  renderTrailingStops,
  renderLiquidationLines,
  renderPriceTags,
} from './orderLineRenderSections';
import { peekPriceTagBufferSize } from './utils/priceTagBuffer';

export type { BackendExecution, TrailingStopLine } from './orderLineTypes';
export type { PendingSetup } from './orderLineTypes';

export const useOrderLinesRenderer = (
  manager: CanvasManager | null,
  hasTradingEnabled: boolean,
  hoveredOrderIdRef: RefObject<string | null>,
  backendExecutions: BackendExecution[] = [],
  pendingSetupsRef?: RefObject<TradingSetup[]>,
  showProfitLossAreas: boolean = true,
  orderLoadingMapRef?: RefObject<Map<string, number>>,
  orderFlashMapRef?: RefObject<Map<string, number>>,
  trailingStopLines: TrailingStopLine[] = [],
  draggedOrderIdRef?: RefObject<string | null>,
  colors?: ChartThemeColors,
  showCurrentPriceTimer: boolean = true,
  stackPriceTags: boolean = true,
  showBreakevenLines: boolean = false,
  breakevenTakerRate: number = 0.0004,
) => {
  const activeOrders = useMemo((): Order[] => {
    return backendExecutions
      .filter(exec => exec.status === 'open' || exec.status === 'pending')
      .map(exec => {
        const openedTime = exec.openedAt
          ? (typeof exec.openedAt === 'string' ? new Date(exec.openedAt).getTime() : exec.openedAt.getTime())
          : null;
        const validOpenedTime = openedTime && openedTime > 1000000000000 ? openedTime : null;
        const openedAtTime = validOpenedTime ?? Date.now();
        return {
          id: exec.id,
          symbol: exec.symbol,
          orderId: '0',
          orderListId: '-1',
          clientOrderId: exec.id,
          price: exec.entryPrice,
          origQty: exec.quantity,
          executedQty: exec.status === 'pending' ? '0' : exec.quantity,
          cummulativeQuoteQty: '0',
          status: exec.status === 'pending' ? 'NEW' as const : 'FILLED' as const,
          timeInForce: 'GTC' as const,
          type: (exec.entryOrderType ?? (exec.status === 'pending' ? 'LIMIT' : 'MARKET')) as Order['type'],
          side: exec.side === 'LONG' ? 'BUY' : 'SELL',
          time: openedAtTime,
          updateTime: Date.now(),
          isWorking: true,
          origQuoteOrderQty: '0',
          entryPrice: parseFloat(exec.entryPrice),
          quantity: parseFloat(exec.quantity),
          orderDirection: exec.side === 'LONG' ? 'long' : 'short',
          stopLoss: exec.stopLoss ? parseFloat(exec.stopLoss) : undefined,
          takeProfit: exec.takeProfit ? parseFloat(exec.takeProfit) : undefined,
          isAutoTrade: !!exec.setupType,
          walletId: '',
          setupType: exec.setupType ?? undefined,
          isPendingLimitOrder: exec.status === 'pending',
          leverage: exec.leverage ?? 1,
          liquidationPrice: exec.liquidationPrice ? parseFloat(exec.liquidationPrice) : undefined,
          breakevenPrice: exec.breakevenPrice ? parseFloat(exec.breakevenPrice) : undefined,
          ...costsOfExecution(exec),
        } as Order;
      });
  }, [backendExecutions]);

  const closeButtonsRef = useRef<PartOfTag<OrderCloseButton>[]>([]);
  const actionsButtonsRef = useRef<PartOfTag<PositionActionsButton>[]>([]);
  const orderHitboxesRef = useRef<PartOfTag<OrderHitbox>[]>([]);
  const sltpHitboxesRef = useRef<PartOfTag<SLTPHitbox>[]>([]);
  const sltpCloseButtonsRef = useRef<PartOfTag<SLTPCloseButton>[]>([]);
  const slTpButtonHitboxesRef = useRef<PartOfTag<SlTpButtonHitbox>[]>([]);
  const tsCloseButtonsRef = useRef<PartOfTag<TrailingStopCloseButton>[]>([]);
  const tagsInDrawOrderRef = useRef<ScreenBox[]>([]);

  const forgetClickableAreas = (): void => {
    closeButtonsRef.current = [];
    actionsButtonsRef.current = [];
    orderHitboxesRef.current = [];
    sltpHitboxesRef.current = [];
    sltpCloseButtonsRef.current = [];
    slTpButtonHitboxesRef.current = [];
    tsCloseButtonsRef.current = [];
    tagsInDrawOrderRef.current = [];
  };

  const renderOrderLines = (): boolean => {
    forgetClickableAreas();
    const pendingSetups = pendingSetupsRef?.current ?? [];
    const hasOrders = activeOrders.length > 0;
    const hasPendingSetups = pendingSetups.filter(s => s.visible).length > 0;
    if (!manager) return false;
    const hasBufferedIndicatorTags = peekPriceTagBufferSize(manager) > 0;
    if (!hasOrders && !hasPendingSetups && !hasBufferedIndicatorTags) return false;
    if (!hasTradingEnabled && activeOrders.length === 0 && !hasPendingSetups && !hasBufferedIndicatorTags) return false;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    const klines = manager.getKlines();
    if (!ctx || !dimensions || !klines.length) return false;

    const { chartWidth, chartHeight } = dimensions;
    const lastKline = klines[klines.length - 1];
    if (!lastKline) return false;

    const currentPrice = getKlineClose(lastKline);
    const currentPriceY = manager.priceToY(currentPrice);
    const currentPriceTagInBounds = currentPriceY >= 0 && currentPriceY <= chartHeight;
    const currentPriceTagHeight = showCurrentPriceTimer ? 18 + 16 : 18;
    const now = performance.now();

    const flashStoreState = useOrderFlashStore.getState();
    const flashMap = flashStoreState.flashes;

    const rc: RenderContext = {
      ctx,
      manager,
      chartWidth,
      chartHeight,
      klines,
      currentPrice,
      now,
      isOrderLoading: (orderId: string) => {
        const loadingSince = orderLoadingMapRef?.current?.get(orderId);
        return loadingSince !== undefined && Date.now() - loadingSince < ORDER_LINE_ANIMATION.LOADING_TIMEOUT_MS;
      },
      getFlashAlpha: (orderId: string) => {
        const localFlashTime = orderFlashMapRef?.current?.get(orderId);
        const storeFlashTime = flashMap.get(orderId);
        const flashTime = Math.max(localFlashTime ?? 0, storeFlashTime ?? 0) || 0;
        if (!flashTime) return 0;
        const elapsed = now - flashTime;
        if (elapsed >= ORDER_LINE_ANIMATION.FLASH_DURATION_MS) {
          orderFlashMapRef?.current?.delete(orderId);
          if (storeFlashTime) flashStoreState.clearFlash(orderId);
          return 0;
        }
        rc.needsAnimation = true;
        return (1 - elapsed / ORDER_LINE_ANIMATION.FLASH_DURATION_MS) * 0.6;
      },
      priceTags: [],
      tagsInDrawOrder: tagsInDrawOrderRef.current,
      closeButtons: closeButtonsRef.current,
      actionsButtons: actionsButtonsRef.current,
      orderHitboxes: orderHitboxesRef.current,
      sltpHitboxes: sltpHitboxesRef.current,
      sltpCloseButtons: sltpCloseButtonsRef.current,
      slTpButtonHitboxes: slTpButtonHitboxesRef.current,
      tsCloseButtons: tsCloseButtonsRef.current,
      needsAnimation: false,
      showProfitLossAreas,
      infoTagBg: colors?.background ?? 'rgba(26, 32, 44, 0.95)',
      infoTagText: colors?.text ?? '#ffffff',
      currentPriceTag: stackPriceTags && currentPriceTagInBounds
        ? { y: currentPriceY + currentPriceTagHeight / 2 - 9, height: currentPriceTagHeight }
        : null,
      stackPriceTags,
      showBreakevenLines,
      breakevenTakerRate,
      breakevenLineColor: colors?.text ?? '#ffffff',
    };

    const pendingOrders = activeOrders.filter((order) => isOrderPending(order));
    const activeOrdersList = activeOrders.filter((order) => isOrderActive(order));

    const hoveredOrderId = hoveredOrderIdRef.current;
    const pendingOrdersToRender = hoveredOrderId
      ? pendingOrders.filter(o => getOrderId(o) !== hoveredOrderId)
      : pendingOrders;
    const hoveredPendingOrder = hoveredOrderId
      ? pendingOrders.find(o => getOrderId(o) === hoveredOrderId)
      : null;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, chartWidth, chartHeight);
    ctx.clip();

    const groupedPositions = groupActivePositions(activeOrdersList, currentPrice);

    renderPendingOrders(rc, pendingOrdersToRender);

    let hoveredPosition: GroupedPosition | null = null;
    const positionsToRender: GroupedPosition[] = [];
    const allPositions: GroupedPosition[] = [];

    groupedPositions.forEach((position) => {
      allPositions.push(position);
      const isHovered = hoveredOrderId && position.orderIds.includes(hoveredOrderId);
      if (isHovered) {
        hoveredPosition = position;
      } else {
        positionsToRender.push(position);
      }
    });

    renderPositions(rc, positionsToRender);

    const isDraggedOrder = hoveredPendingOrder && draggedOrderIdRef?.current === getOrderId(hoveredPendingOrder);
    if (hoveredPendingOrder && !isDraggedOrder) {
      renderHoveredPendingOrder(rc, hoveredPendingOrder);
    }

    if (hoveredPosition) {
      renderHoveredPosition(rc, hoveredPosition);
    }

    renderPositionSLTP(rc, allPositions);
    renderPendingSetups(rc, pendingSetups);

    ctx.restore();

    renderTrailingStops(rc, trailingStopLines);

    renderLiquidationLines(rc, allPositions);
    renderPriceTags(rc);

    return rc.needsAnimation;
  };

  const onTopAt = <T,>(x: number, y: number, partsRef: RefObject<PartOfTag<T>[]>): PartOfTag<T>[] =>
    partsOfTopTagAt(x, y, tagsInDrawOrderRef.current, partsRef.current);

  const getClickedOrderId = (x: number, y: number): string | null =>
    hitTestGetClickedOrderId(x, y, onTopAt(x, y, tsCloseButtonsRef), onTopAt(x, y, sltpCloseButtonsRef), onTopAt(x, y, closeButtonsRef));

  const getClickedPositionActions = (x: number, y: number) =>
    hitTestGetClickedPositionActions(x, y, onTopAt(x, y, actionsButtonsRef));

  const getOrderAtPosition = (x: number, y: number): Order | null =>
    hitTestGetOrderAtPosition(x, y, manager, hasTradingEnabled, onTopAt(x, y, orderHitboxesRef));

  const getHoveredOrder = (x: number, y: number): Order | null =>
    hitTestGetHoveredOrder(x, y, onTopAt(x, y, orderHitboxesRef));

  const getSLTPAtPosition = (x: number, y: number): { orderId: string; type: 'stopLoss' | 'takeProfit'; price: number } | null =>
    hitTestGetSLTPAtPosition(x, y, onTopAt(x, y, sltpHitboxesRef));

  const getSlTpButtonAtPosition = (x: number, y: number): { executionId: string; type: 'stopLoss' | 'takeProfit' } | null =>
    hitTestGetSlTpButtonAtPosition(x, y, onTopAt(x, y, slTpButtonHitboxesRef));

  return { renderOrderLines, forgetClickableAreas, getClickedOrderId, getClickedPositionActions, getOrderAtPosition, getHoveredOrder, getSLTPAtPosition, getSlTpButtonAtPosition };
};
