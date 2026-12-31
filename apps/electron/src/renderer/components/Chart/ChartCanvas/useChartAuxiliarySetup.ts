import type { Kline, Order } from '@marketmind/types';
import { useSlTpPlacementMode } from '@renderer/hooks/useSlTpPlacementMode';
import { useGridOrderStore } from '@renderer/store/gridOrderStore';
import { useTrailingStopPlacementStore } from '@renderer/store/trailingStopPlacementStore';
import type { RefObject } from 'react';
import { useCallback } from 'react';
import { useGridInteraction, type UseGridInteractionResult } from '../useGridInteraction';
import { useGridPreviewRenderer } from '../useGridPreviewRenderer';
import { useOrderDragHandler, type OrderDragHandler, type RefusedTarget } from '../useOrderDragHandler';
import { usePriceMagnet } from '../usePriceMagnet';
import { useDrawingInteraction, type UseDrawingInteractionResult } from '../drawings/useDrawingInteraction';
import { useDrawingsRenderer, type UseDrawingsRendererResult } from '../drawings/useDrawingsRenderer';
import { useBackendDrawings } from '@renderer/hooks/useBackendDrawings';
import type { CanvasManager, DirtyFlags } from '@renderer/utils/canvas/CanvasManager';
import type { BackendExecution } from '../orderLineTypes';
import type { ChartColors } from '@renderer/hooks/useChartColors';

export interface UseChartAuxiliarySetupProps {
  manager: CanvasManager | null;
  klines: Kline[];
  symbol: string;
  timeframe: string;
  colors: ChartColors;
  hasTradingEnabled: boolean;
  allExecutions: BackendExecution[];
  draggableOrders: Order[];
  handleUpdateOrder: (id: string, updates: Partial<Order>) => void;
  handleGridConfirm: (prices: number[], side: 'BUY' | 'SELL') => Promise<void>;
  dragSlEnabled: boolean;
  dragTpEnabled: boolean;
  slTightenOnly: boolean;
  symbolFiltersData: { tickSize: number } | undefined;
  getOrderAtPosition: (x: number, y: number) => Order | null;
  draggedOrderIdRef: RefObject<string | null>;
  onTargetRefused: (refused: RefusedTarget) => void;
}

export interface ChartAuxiliarySetup {
  orderDragHandler: OrderDragHandler;
  slTpPlacement: ReturnType<typeof useSlTpPlacementMode>;
  tsPlacementActive: boolean;
  tsPlacementPreviewPrice: number | null;
  tsPlacementDeactivate: () => void;
  tsPlacementSetPreview: (price: number | null) => void;
  isGridModeActive: boolean;
  gridInteraction: UseGridInteractionResult;
  renderGridPreview: () => void;
  drawingInteraction: UseDrawingInteractionResult;
  renderDrawings: UseDrawingsRendererResult['render'];
  getClickedTicketButton: UseDrawingsRendererResult['getClickedTicketButton'];
}

export const useChartAuxiliarySetup = ({
  manager,
  klines,
  symbol,
  timeframe,
  colors,
  hasTradingEnabled,
  allExecutions,
  draggableOrders,
  handleUpdateOrder,
  handleGridConfirm,
  dragSlEnabled,
  dragTpEnabled,
  slTightenOnly,
  symbolFiltersData,
  getOrderAtPosition,
  draggedOrderIdRef,
  onTargetRefused,
}: UseChartAuxiliarySetupProps): ChartAuxiliarySetup => {
  const priceToY = useCallback((price: number) => manager?.priceToY(price) ?? 0, [manager]);
  const yToPrice = useCallback((y: number) => manager?.yToPrice(y) ?? 0, [manager]);
  const getPriceAreaHeight = useCallback(() => manager?.getDimensions()?.chartHeight, [manager]);
  const markDirty = useCallback((layer: keyof DirtyFlags) => manager?.markDirty(layer), [manager]);

  const orderDragHandler = useOrderDragHandler({
    orders: draggableOrders,
    updateOrder: handleUpdateOrder,
    priceToY,
    yToPrice,
    getPriceAreaHeight,
    onTargetRefused,
    enabled: hasTradingEnabled && draggableOrders.length > 0,
    slDragEnabled: dragSlEnabled,
    tpDragEnabled: dragTpEnabled,
    slTightenOnly: dragSlEnabled ? slTightenOnly : false,
    getOrderAtPosition,
    markDirty,
    draggedOrderIdRef,
  });

  const slTpPlacement = useSlTpPlacementMode();

  const tsPlacementActive = useTrailingStopPlacementStore((s) => s.isPlacing);
  const tsPlacementPreviewPrice = useTrailingStopPlacementStore((s) => s.previewPrice);
  const tsPlacementDeactivate = useTrailingStopPlacementStore((s) => s.deactivate);
  const tsPlacementSetPreview = useTrailingStopPlacementStore((s) => s.setPreviewPrice);

  const isGridModeActive = useGridOrderStore((s) => s.isGridModeActive);
  const gridSnapEnabled = useGridOrderStore((s) => s.snapEnabled);
  const gridSnapDistancePx = useGridOrderStore((s) => s.snapDistancePx);

  const tickSize = symbolFiltersData?.tickSize ?? 0;

  const { getSnappedPrice } = usePriceMagnet({
    manager,
    enabled: isGridModeActive && gridSnapEnabled,
    snapDistancePx: gridSnapDistancePx,
    executions: allExecutions,
    tickSize: tickSize > 0 ? tickSize : undefined,
  });

  const gridInteraction = useGridInteraction({
    manager,
    enabled: isGridModeActive && hasTradingEnabled,
    getSnappedPrice,
    onGridConfirm: (prices, side) => { void handleGridConfirm(prices, side); },
  });

  const { renderGridPreview } = useGridPreviewRenderer({
    manager,
    getPreviewPrices: gridInteraction.getPreviewPrices,
  });

  const drawingInteraction = useDrawingInteraction({
    manager,
    klines,
    symbol,
    interval: timeframe,
  });

  useBackendDrawings(symbol, timeframe, klines);

  const { render: renderDrawings, getClickedTicketButton } = useDrawingsRenderer({
    manager,
    symbol,
    interval: timeframe,
    klines,
    colors: { bullish: colors.bullish, bearish: colors.bearish, crosshair: colors.crosshair },
    themeColors: colors,
    pendingDrawingRef: drawingInteraction.pendingDrawingRef,
    lastSnapRef: drawingInteraction.lastSnapRef,
  });

  return {
    orderDragHandler,
    slTpPlacement,
    tsPlacementActive,
    tsPlacementPreviewPrice,
    tsPlacementDeactivate,
    tsPlacementSetPreview,
    isGridModeActive,
    gridInteraction,
    renderGridPreview,
    drawingInteraction,
    renderDrawings,
    getClickedTicketButton,
  };
};
