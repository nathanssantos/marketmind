import { Box } from '@chakra-ui/react';
import type { Kline, MarketType, TimeInterval } from '@marketmind/types';
import { PositionActionsPopover } from '@renderer/components/Trading/PositionActionsPopover';
import { PointTooltip } from '@renderer/components/ui';
import { useChartColors } from '@renderer/hooks/useChartColors';
import { useEventRefreshScheduler } from '@renderer/hooks/useEventRefreshScheduler';
import { useIndicatorVisibility } from '@renderer/hooks/useIndicatorVisibility';
import type { KlineSource } from '@renderer/hooks/useKlineLiveStream';
import { useLiquidityHeatmap } from '@renderer/hooks/useLiquidityHeatmap';
import { useMarketEvents } from '@renderer/hooks/useMarketEvents';
import { useTradingMarketType } from '@renderer/hooks/useTradingMarketType';
import { useTradingShortcuts } from '@renderer/hooks/useTradingShortcuts';
import { isFuturesFlowAvailable, useChartLayerFlags } from '@renderer/store/chartLayersStore';
import { compositeKey, useDrawingStore } from '@renderer/store/drawingStore';
import { useChartPref, useTradingPref } from '@renderer/store/preferencesStore';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import type { ReactElement } from 'react';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { arePropsStructurallyEqual } from './ChartCanvas/arePropsStructurallyEqual';
import { ChartCloseDialog } from './ChartCanvas/ChartCloseDialog';
import type { DrawingGestures, OrderPreview, ScreenPoint } from './ChartCanvas/chartInteractionTypes';
import { leaveChartTools } from './ChartCanvas/leaveChartTools';
import { PatternDialogs } from './ChartCanvas/PatternDialogs';
import { prefillTicketFromDrawing } from './ChartCanvas/prefillTicketFromDrawing';
import { useChartAuxiliarySetup } from './ChartCanvas/useChartAuxiliarySetup';
import { useChartBaseRenderers } from './ChartCanvas/useChartBaseRenderers';
import { useChartCanvasSync } from './ChartCanvas/useChartCanvasSync';
import { useChartHover } from './ChartCanvas/useChartHover';
import { useChartInteraction } from './ChartCanvas/useChartInteraction';
import { useChartKeyboardShortcuts } from './ChartCanvas/useChartKeyboardShortcuts';
import { useChartOverlayEffects } from './ChartCanvas/useChartOverlayEffects';
import { useChartPanelHeights } from './ChartCanvas/useChartPanelHeights';
import { useChartPlacementHandlers } from './ChartCanvas/useChartPlacementHandlers';
import { useChartRenderPipeline } from './ChartCanvas/useChartRenderPipeline';
import { useChartTradingActions } from './ChartCanvas/useChartTradingActions';
import { useChartTradingData } from './ChartCanvas/useChartTradingData';
import { useCursorManager } from './ChartCanvas/useCursorManager';
import { useEntryPreviewKeys } from './ChartCanvas/useEntryPreviewKeys';
import { useGenericChartIndicatorRenderers } from './ChartCanvas/useGenericChartIndicatorRenderers';
import { useGenericChartIndicators } from './ChartCanvas/useGenericChartIndicators';
import { useLatestPriceRef } from './ChartCanvas/useLatestPriceRef';
import { usePatternLayer } from './ChartCanvas/usePatternLayer';
import { usePositionActions } from './ChartCanvas/usePositionActions';
import { useStrategyLayer } from './ChartCanvas/useStrategyLayer';
import { useVisibleLayers } from './ChartCanvas/useVisibleLayers';
import { useVisibleSetupsRef } from './ChartCanvas/useVisibleSetupsRef';
import { ChartContextMenuManager } from './ChartContextMenuManager';
import { ChartNavigation } from './ChartNavigation';
import { ChartPerfOverlay } from './ChartPerfOverlay';
import { DrawingToolbar } from './drawings/DrawingToolbar';
import { TextEditOverlay } from './drawings/TextEditOverlay';
import { useDrawingHistoryShortcuts } from './drawings/useDrawingHistoryShortcuts';
import { StrategySignalPopover } from './StrategySignalPopover';
import { useChartCanvas } from './useChartCanvas';
import { useEventScaleRenderer } from './useEventScaleRenderer';
import { useOrderLinesRenderer } from './useOrderLinesRenderer';

export interface ChartCanvasProps {
  readonly klines: Kline[];
  readonly klineSource?: KlineSource;
  readonly symbol?: string;
  readonly marketType?: MarketType;
  readonly width?: string | number;
  readonly height?: string | number;
  readonly chartType?: 'kline' | 'line';
  readonly advancedConfig?: ChartAppearanceConfig;
  readonly timeframe?: string;
  readonly onNearLeftEdge?: () => void;
  readonly panelId?: string;
}

const ChartCanvasInternal = ({
  klines,
  klineSource,
  symbol,
  marketType,
  width = '100%',
  height = '600px',
  chartType = 'kline',
  advancedConfig,
  timeframe = '1h',
  onNearLeftEdge,
  panelId,
}: ChartCanvasProps): ReactElement => {
  perfMonitor.recordComponentRender('ChartCanvas', `${symbol ?? '?'}@${timeframe}`);

  const [showGrid] = useChartPref('showGrid', true);
  const [showCurrentPriceLine] = useChartPref('showCurrentPriceLine', true);
  const [showCrosshair] = useChartPref('showCrosshair', true);
  const [stackPriceTags] = useChartPref<boolean>('stackPriceTags', true);
  const [showProfitLossAreas] = useChartPref('showProfitLossAreas', false);
  const [showBreakevenLines] = useChartPref<boolean>('showBreakevenLines', false);
  const [showEventRow] = useChartPref('showEventRow', false);
  const [liquidityColorMode] = useChartPref<'colored' | 'intensity'>('liquidityColorMode', 'colored');
  const [chartFlipped] = useChartPref<boolean>('chartFlipped', false);
  const [dragSlEnabled] = useTradingPref<boolean>('dragSlEnabled', true);
  const [dragTpEnabled] = useTradingPref<boolean>('dragTpEnabled', true);
  const [slTightenOnly] = useTradingPref<boolean>('slTightenOnly', false);

  const { showVolume, showOrb, heatmapEnabled } = useIndicatorVisibility();
  const colors = useChartColors();
  const layerFlags = useChartLayerFlags(panelId ?? '');
  const showsFuturesFlow = isFuturesFlowAvailable(marketType) && layerFlags.heatmap;
  const { dataRef: heatmapDataRef } = useLiquidityHeatmap(symbol ?? null, heatmapEnabled && showsFuturesFlow);

  const drawingKey = compositeKey(symbol ?? '', timeframe);
  const hasDrawings = useDrawingStore((s) => (s.drawingsByKey[drawingKey]?.length ?? 0) > 0);
  useDrawingHistoryShortcuts({ symbol: symbol ?? '', interval: timeframe, panelId, enabled: !!symbol });

  const tradingMarketType = useTradingMarketType(marketType);
  const tradingData = useChartTradingData({ symbol, marketType: tradingMarketType });
  const { activeWallet, backendWalletId, hasTradingEnabled, allExecutions, orderLoadingMapRef } = tradingData;

  const { canvasRef, manager, managerRef, isPanning, handleMouseDown, handleMouseMove, handleMouseUp, handleMouseLeave } = useChartCanvas({
    klines,
    symbol,
    onNearLeftEdge,
  });
  const visibleSetupsRef = useVisibleSetupsRef(managerRef);
  useChartCanvasSync({ manager, klineSource, isPanning, colors, isFlipped: chartFlipped, advancedConfig });

  const [orderToClose, setOrderToClose] = useState<string | null>(null);
  const mousePositionRef = useRef<ScreenPoint | null>(null);
  const orderPreviewRef = useRef<OrderPreview | null>(null);
  const hoveredOrderIdRef = useRef<string | null>(null);
  const draggedOrderIdRef = useRef<string | null>(null);
  const { hoveredKlineIndexRef, setHoveredKline } = useChartHover({ symbol, timeframe, klines, klineSource, isPanning, managerRef });
  const latestKlinesPriceRef = useLatestPriceRef({ symbol, klines, managerRef });

  const {
    handleLongEntry,
    handleShortEntry,
    handleOrderCloseRequest,
    handleConfirmCloseOrder,
    handleUpdateOrder,
    handleTargetRefused,
    handleGridConfirm,
    draggableOrders,
    updateTsConfig,
    warning,
  } = useChartTradingActions({ ...tradingData, symbol, marketType: tradingMarketType, manager, latestKlinesPriceRef, setOrderToClose });
  const onLongEntry = (price: number): void => { void handleLongEntry(price); };
  const onShortEntry = (price: number): void => { void handleShortEntry(price); };

  const drawingInteractionRef = useRef<DrawingGestures | null>(null);
  const { shiftPressed, altPressed } = useTradingShortcuts({
    onLongEntry,
    onShortEntry,
    onEscape: () => leaveChartTools({ manager, orderPreviewRef, drawingInteractionRef }),
    enabled: true,
  });
  useEntryPreviewKeys({ manager, shiftPressed, altPressed, mousePositionRef, orderPreviewRef });

  const needsMarketEvents = showEventRow || showOrb;
  const { events: marketEvents, refetch: refetchMarketEvents } = useMarketEvents({ klines, enabled: needsMarketEvents });
  useEventRefreshScheduler({
    activeWatchers: tradingData.watcherStatus?.activeWatchers ?? [],
    chartInterval: timeframe as TimeInterval,
    enabled: needsMarketEvents,
    onRefresh: refetchMarketEvents,
  });

  const baseRenderers = useChartBaseRenderers({
    manager, colors, chartType, advancedConfig,
    showGrid, showCurrentPriceLine, showCrosshair,
    hoveredKlineIndexRef, mousePositionRef,
    timeframe, symbol, marketType,
  });

  const liveDataTarget = useMemo(
    () => (symbol && marketType && timeframe ? { symbol, marketType, timeframe } : null),
    [symbol, marketType, timeframe],
  );
  const { outputsRef } = useGenericChartIndicators({
    klines,
    externalContext: { marketEvents, liquidityHeatmap: heatmapDataRef.current },
    managerRef,
    liveDataTarget,
    klineSource,
    panelId,
  });
  const volumeHeightRatio = advancedConfig?.volumeHeightRatio;
  const genericRenderers = useGenericChartIndicatorRenderers({
    manager,
    colors,
    outputsRef,
    external: { marketEvents, liquidityHeatmapRef: heatmapDataRef, liquidityColorMode, timeframe, hoveredKlineIndexRef, volumeHeightRatio },
    panelId,
  });
  const { render: renderEventScale } = useEventScaleRenderer({ manager, events: marketEvents, colors, enabled: showEventRow });

  const orderLines = useOrderLinesRenderer({
    manager,
    hasTradingEnabled,
    hoveredOrderIdRef,
    executions: allExecutions,
    pendingSetupsRef: visibleSetupsRef,
    showProfitLossAreas,
    orderLoadingMapRef,
    orderFlashMapRef: tradingData.orderFlashMapRef,
    trailingStopLines: tradingData.trailingStopLines,
    draggedOrderIdRef,
    colors,
    stackPriceTags,
    showBreakevenLines,
  });

  const {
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
  } = useChartAuxiliarySetup({
    manager, klines, symbol: symbol ?? '', timeframe, colors, hasTradingEnabled,
    allExecutions, draggableOrders, handleUpdateOrder, handleGridConfirm,
    dragSlEnabled, dragTpEnabled, slTightenOnly, symbolFiltersData: tradingData.symbolFiltersData,
    getOrderAtPosition: orderLines.getOrderAtPosition, draggedOrderIdRef, onTargetRefused: handleTargetRefused,
  });
  useLayoutEffect(() => {
    drawingInteractionRef.current = drawingInteraction;
  }, [drawingInteraction]);

  const visibleLayers = useVisibleLayers({
    flags: layerFlags,
    renderOrderLines: orderLines.renderOrderLines,
    forgetClickableAreas: orderLines.forgetClickableAreas,
    renderDrawings,
    genericRenderers,
  });

  const cursorManager = useCursorManager(canvasRef);
  const positionActions = usePositionActions(allExecutions, activeWallet);
  const { handleCanvasMouseMove, handleCanvasMouseDown, handleCanvasMouseUp, handleCanvasMouseLeave } = useChartInteraction({
    manager, canvasRef, klines, advancedConfig,
    showVolume, isPanning, shiftPressed, altPressed,
    mousePositionRef, orderPreviewRef, hoveredOrderIdRef,
    setHoveredKline, setOrderToClose: handleOrderCloseRequest,
    getHoveredOrder: orderLines.getHoveredOrder,
    getClickedOrderId: orderLines.getClickedOrderId,
    getSLTPAtPosition: orderLines.getSLTPAtPosition,
    getClickedPositionActions: orderLines.getClickedPositionActions,
    onPositionActions: positionActions.open,
    getClickedTicketButton,
    onUseInTicket: (drawingId) => prefillTicketFromDrawing({ drawingId, symbol: symbol ?? '', timeframe }),
    onLongEntry,
    onShortEntry,
    orderDragHandler, gridInteraction: isGridModeActive ? gridInteraction : undefined,
    drawingInteraction, cursorManager,
    handleMouseMove, handleMouseDown, handleMouseUp, handleMouseLeave,
  });

  const { handleCanvasMouseMoveWrapped, handleCanvasMouseDownWrapped } = useChartPlacementHandlers({
    manager, canvasRef, allExecutions, backendWalletId, symbol,
    slTpPlacement, tsPlacementActive, tsPlacementDeactivate, tsPlacementSetPreview,
    cursorManager, getSlTpButtonAtPosition: orderLines.getSlTpButtonAtPosition,
    applyOptimistic: tradingData.applyOptimistic, orderLoadingMapRef,
    handleUpdateOrder, updateTsConfig, warning,
    handleCanvasMouseMove, handleCanvasMouseDown,
  });

  useChartKeyboardShortcuts({ manager, symbol, panelId, timeframe, slTpPlacement, tsPlacementActive, tsPlacementDeactivate, orderDragHandler, allExecutions });
  useChartOverlayEffects({ ...tradingData, manager });
  useChartPanelHeights({ manager, showEventRow, indicatorsEnabled: layerFlags.indicators, panelId });

  const strategyLayer = useStrategyLayer({ panelId, symbol, timeframe, marketType, visible: layerFlags.setupMarkers, manager, klines, colors });
  const patternLayer = usePatternLayer({ panelId, klines, manager, colors, isVisible: layerFlags.candlePatterns, canvasRef, strategyLayer });

  useChartRenderPipeline({
    manager, chartType, colors, allExecutions,
    baseRenderers, ...visibleLayers,
    renderGridPreview, renderEventScale,
    renderCandlePatterns: patternLayer.render,
    renderStrategies: strategyLayer.render,
    orderDragHandler, slTpPlacement, tsPlacementActive, tsPlacementPreviewPrice, orderPreviewRef,
  });

  const resetView = useCallback((): void => manager?.resetToInitialView(), [manager]);
  const showNextKline = useCallback((): void => manager?.panToNextKline(), [manager]);
  const clearAllDrawings = (): void => {
    if (symbol) useDrawingStore.getState().setDrawingsForSymbol(symbol, timeframe, []);
    manager?.markDirty('overlays');
  };

  return (
    <>
      <ChartCloseDialog
        orderToClose={orderToClose}
        onOpenChange={(open) => !open && setOrderToClose(null)}
        onConfirmClose={() => { void handleConfirmCloseOrder(orderToClose); }}
        allExecutions={allExecutions}
        manager={manager}
        symbol={symbol ?? ''}
        wallet={activeWallet}
      />
      <PositionActionsPopover
        open={!!positionActions.anchor}
        onOpenChange={(open) => { if (!open) positionActions.close(); }}
        anchorRect={positionActions.anchor?.rect ?? null}
        symbol={symbol ?? ''}
        walletId={backendWalletId}
        currentPosition={positionActions.currentPosition}
        isSpotAccount={isBinanceSpotAccount(activeWallet)}
      />
      <ChartContextMenuManager hasDrawings={hasDrawings} onClearAllDrawings={clearAllDrawings}>
        <Box position="relative" width={width} height={height} overflow="hidden" bg={colors.background} userSelect="none">
          <canvas
            ref={canvasRef}
            onMouseDown={handleCanvasMouseDownWrapped}
            onMouseMove={(event) => { patternLayer.hoverMarks(event); handleCanvasMouseMoveWrapped(event); }}
            onMouseUp={handleCanvasMouseUp}
            onMouseLeave={() => { strategyLayer.hoverAt(null); handleCanvasMouseLeave(); }}
            onClick={patternLayer.openMark}
            onWheel={() => strategyLayer.hoverAt(null)}
            style={{ width: '100%', height: '100%', cursor: 'crosshair', display: 'block' }}
          />
          <DrawingToolbar manager={manager} symbol={symbol ?? ''} interval={timeframe} />
          <TextEditOverlay manager={manager} symbol={symbol ?? ''} interval={timeframe} />
          <ChartNavigation onResetView={resetView} onNextKline={showNextKline} totalPanelHeight={manager?.getTotalPanelHeight() ?? 0} />
          <ChartPerfOverlay />
        </Box>
      </ChartContextMenuManager>
      <PatternDialogs selected={patternLayer.selected} onClose={patternLayer.closeSelected} klines={klines} />
      {strategyLayer.hovered ? <PointTooltip {...strategyLayer.hovered} /> : null}
      {strategyLayer.selected ? (
        <StrategySignalPopover
          anchor={strategyLayer.selected.anchor}
          signal={strategyLayer.selected.signal}
          onClose={strategyLayer.closeSelected}
        />
      ) : null}
    </>
  );
};

export const ChartCanvas = memo(ChartCanvasInternal, arePropsStructurallyEqual);
