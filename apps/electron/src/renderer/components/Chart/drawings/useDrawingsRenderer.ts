import type { Drawing } from '@marketmind/chart-studies';
import { createDrawingResolver } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { useIsCustomSymbol } from '@renderer/hooks/useIsCustomSymbol';
import { useWalletFees } from '@renderer/hooks/useWalletFees';
import { compositeKey, useDrawingStore } from '@renderer/store/drawingStore';
import { useUIPref } from '@renderer/store/preferencesStore';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';
import { createDrawingMapper } from '@renderer/utils/canvas/canvasHelpers';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { trpc } from '@renderer/utils/trpc';
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLatestRef } from '../useLatestRef';
import { isDrawingInViewport } from './isDrawingInViewport';
import { computePositionRisk } from './renderers/positionRiskMath';
import { renderDrawing, type DrawingFrame } from './renderers/renderDrawing';
import { renderHorizontalLineTag } from './renderers/renderHorizontalLine';
import type { TicketButtonRef } from './renderers/renderPosition';
import { renderSnapIndicator } from './renderers/renderSnapIndicator';
import type { OHLCSnapIndicator } from './useDrawingInteraction';

interface UseDrawingsRendererProps {
  manager: CanvasManager | null;
  symbol: string;
  interval: string;
  klines: Kline[];
  colors: DrawingFrame['colors'];
  themeColors: ChartThemeColors;
  pendingDrawingRef: RefObject<Drawing | null>;
  lastSnapRef: RefObject<OHLCSnapIndicator | null>;
}

interface ClickedTicketButton {
  drawingId: string;
  rect: TicketButtonRef;
}

export interface UseDrawingsRendererResult {
  render: () => void;
  getClickedTicketButton: (x: number, y: number) => ClickedTicketButton | null;
}

const DEFAULT_RISK_WARNING_THRESHOLD_PCT = 2;
const LEVERAGE_STALE_TIME_MS = 60_000;

const contains = ({ x: left, y: top, width, height }: TicketButtonRef, x: number, y: number): boolean =>
  x >= left && x <= left + width && y >= top && y <= top + height;

const useRiskContext = (manager: CanvasManager | null, symbol: string): DrawingFrame['getRiskContext'] => {
  const { activeWallet } = useActiveWallet();
  const { taker: takerRate } = useWalletFees(activeWallet?.id, activeWallet?.marketType ?? 'FUTURES');
  const balance = parseFloat(activeWallet?.currentBalance ?? '0');
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);
  const isCustomSymbol = useIsCustomSymbol(symbol);
  const { data: symbolLeverage } = trpc.futuresTrading.getSymbolLeverage.useQuery(
    { walletId: activeWallet?.id ?? '', symbol },
    { enabled: Boolean(activeWallet?.id) && Boolean(symbol) && !isCustomSymbol, staleTime: LEVERAGE_STALE_TIME_MS },
  );
  const leverage = symbolLeverage?.leverage ?? 1;
  const [warningThresholdPct] = useUIPref('riskWarningThresholdPct', DEFAULT_RISK_WARNING_THRESHOLD_PCT);
  const inputsRef = useLatestRef({ sizePercent, balance, leverage, takerRate, warningThresholdPct });

  useEffect(() => {
    if (manager) manager.markDirty('overlays');
  }, [manager, balance, sizePercent, leverage, warningThresholdPct]);

  return useCallback((entryPrice, stopLossPrice) => {
    const { warningThresholdPct: threshold, ...account } = inputsRef.current;
    const { exposurePercent } = computePositionRisk({ entryPrice, stopLossPrice, ...account });
    return Number.isFinite(exposurePercent) ? { exposurePercent, warningThresholdPct: threshold } : null;
  }, [inputsRef]);
};

export const useDrawingsRenderer = ({
  manager,
  symbol,
  interval,
  klines,
  colors,
  themeColors,
  pendingDrawingRef,
  lastSnapRef,
}: UseDrawingsRendererProps): UseDrawingsRendererResult => {
  const klinesRef = useLatestRef(klines);
  const resolveRef = useRef(createDrawingResolver());
  const { t } = useTranslation();
  const barsLabel = t('chart.drawingToolbar.bars');
  const ticketButtonsRef = useRef<ClickedTicketButton[]>([]);
  const getRiskContext = useRiskContext(manager, symbol);

  useEffect(() => {
    if (!manager || !symbol) return;
    const key = compositeKey(symbol, interval);
    return useDrawingStore.subscribe((state, previousState) => {
      if (state.drawingsByKey[key] !== previousState.drawingsByKey[key]) manager.markDirty('overlays');
    });
  }, [manager, symbol, interval]);

  const render = useCallback((): void => {
    const ctx = manager?.getContext();
    const dimensions = manager?.getDimensions();
    if (!manager || !ctx || !dimensions) return;

    const store = useDrawingStore.getState();
    const rawDrawings = store.getDrawingsForSymbol(symbol, interval);
    const pendingDrawing = pendingDrawingRef.current;
    const snapIndicator = lastSnapRef.current;
    if (rawDrawings.length === 0 && !pendingDrawing && !snapIndicator) return;

    const { chartWidth, chartHeight } = dimensions;
    const mapper = createDrawingMapper(manager);
    const viewport = manager.getViewport();

    const visibleDrawings = [...rawDrawings]
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((drawing) => resolveRef.current(drawing, klinesRef.current))
      .filter((drawing) => drawing.visible && isDrawingInViewport(drawing, viewport));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, chartWidth, chartHeight);
    ctx.clip();

    const frame: DrawingFrame = { ctx, mapper, chartWidth, chartHeight, colors, themeColors, barsLabel, getRiskContext };

    ticketButtonsRef.current = [];
    for (const drawing of visibleDrawings) {
      const ticketButton: TicketButtonRef = { x: 0, y: 0, width: 0, height: 0 };
      renderDrawing({ ...frame, drawing, isSelected: drawing.id === store.selectedDrawingId, ticketButton });
      if (ticketButton.width > 0) ticketButtonsRef.current.push({ drawingId: drawing.id, rect: ticketButton });
    }
    if (pendingDrawing) renderDrawing({ ...frame, drawing: pendingDrawing, isSelected: false });

    ctx.restore();

    for (const drawing of visibleDrawings) {
      if (drawing.type === 'horizontalLine') renderHorizontalLineTag(ctx, drawing, mapper, chartWidth, chartHeight);
    }
    if (snapIndicator) renderSnapIndicator(ctx, snapIndicator, themeColors);
  }, [manager, symbol, interval, colors, themeColors, barsLabel, getRiskContext, klinesRef, pendingDrawingRef, lastSnapRef]);

  const getClickedTicketButton = useCallback(
    (x: number, y: number) => ticketButtonsRef.current.find(({ rect }) => contains(rect, x, y)) ?? null,
    [],
  );

  return { render, getClickedTicketButton };
};
