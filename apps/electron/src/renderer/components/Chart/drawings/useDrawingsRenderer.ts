import type { CoordinateMapper, Drawing, DrawingType, LongPositionDrawing, ShortPositionDrawing } from '@marketmind/chart-studies';
import { createDrawingResolver } from '@marketmind/chart-studies';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { Kline } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { createDrawingMapper } from '@renderer/utils/canvas/canvasHelpers';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isDrawingInViewport } from './isDrawingInViewport';
import { renderLine } from './renderers/renderLine';
import { renderRectangle } from './renderers/renderRectangle';
import { renderPencil } from './renderers/renderPencil';
import { renderRuler } from './renderers/renderRuler';
import { renderArea } from './renderers/renderArea';
import { renderFibonacci } from './renderers/renderFibonacci';
import { renderArrow } from './renderers/renderArrow';
import { renderRay } from './renderers/renderRay';
import { renderHorizontalLine, renderHorizontalLineTag } from './renderers/renderHorizontalLine';
import { renderChannel } from './renderers/renderChannel';
import { renderTrendLine } from './renderers/renderTrendLine';
import { renderPriceRange } from './renderers/renderPriceRange';
import { renderVerticalLine } from './renderers/renderVerticalLine';
import { renderHighlighter } from './renderers/renderHighlighter';
import { renderEllipse } from './renderers/renderEllipse';
import { renderPitchfork } from './renderers/renderPitchfork';
import { renderGannFan } from './renderers/renderGannFan';
import { renderText } from './renderers/renderText';
import { renderPosition, type TicketButtonRef, type PositionRiskContext } from './renderers/renderPosition';
import { computePositionRisk } from './renderers/positionRiskMath';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useWalletFees } from '@renderer/hooks/useWalletFees';
import { useIsCustomSymbol } from '@renderer/hooks/useIsCustomSymbol';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';
import { useUIPref } from '@renderer/store/preferencesStore';
import { trpc } from '@renderer/utils/trpc';
import { renderDrawingHandles } from './drawingHandles';
import type { OHLCSnapIndicator } from './useDrawingInteraction';

const SNAP_INDICATOR_RADIUS = 4;
const SNAP_INDICATOR_COLOR = 'rgba(59, 130, 246, 0.6)';
const SNAP_LABEL_FONT = '10px sans-serif';
const SNAP_LABEL_COLOR = 'rgba(59, 130, 246, 0.9)';
const SNAP_LABEL_OFFSET_X = 8;
const SNAP_LABEL_OFFSET_Y = -8;

const OHLC_LABELS: Record<OHLCSnapIndicator['ohlcType'], string> = {
  open: 'O',
  high: 'H',
  low: 'L',
  close: 'C',
  // Drawing-handle snap reuses the indicator dot but skips the letter
  // (no meaningful OHLC label for an arbitrary anchor point).
  handle: '',
};

interface UseDrawingsRendererProps {
  manager: CanvasManager | null;
  symbol: string;
  interval: string;
  klines: Kline[];
  colors: {
    bullish: string;
    bearish: string;
    crosshair: string;
  };
  themeColors: ChartThemeColors;
  pendingDrawingRef: React.MutableRefObject<Drawing | null>;
  lastSnapRef: React.MutableRefObject<OHLCSnapIndicator | null>;
}

interface DrawingFrame {
  ctx: CanvasRenderingContext2D;
  mapper: CoordinateMapper;
  chartWidth: number;
  chartHeight: number;
  colors: { bullish: string; bearish: string; crosshair: string };
  themeColors: ChartThemeColors;
  barsLabel: string;
  getRiskContext: (entryPrice: number, stopLossPrice: number) => PositionRiskContext | null;
}

interface DrawingToRender<D extends Drawing = Drawing> extends DrawingFrame {
  drawing: D;
  isSelected: boolean;
  ticketButton?: TicketButtonRef;
}

type DrawingRenderers = { [T in DrawingType]: (context: DrawingToRender<Extract<Drawing, { type: T }>>) => void };

const renderPositionDrawing = ({ ctx, drawing, mapper, isSelected, chartWidth, ticketButton, getRiskContext }: DrawingToRender<LongPositionDrawing | ShortPositionDrawing>): void =>
  renderPosition(ctx, drawing, mapper, isSelected, chartWidth, ticketButton, getRiskContext(drawing.entryPrice, drawing.stopLossPrice));

const DRAWING_RENDERERS: DrawingRenderers = {
  line: ({ ctx, drawing, mapper, isSelected }) => renderLine(ctx, drawing, mapper, isSelected),
  rectangle: ({ ctx, drawing, mapper, isSelected }) => renderRectangle(ctx, drawing, mapper, isSelected),
  pencil: ({ ctx, drawing, mapper, isSelected }) => renderPencil(ctx, drawing, mapper, isSelected),
  highlighter: ({ ctx, drawing, mapper, isSelected }) => renderHighlighter(ctx, drawing, mapper, isSelected),
  arrow: ({ ctx, drawing, mapper, isSelected }) => renderArrow(ctx, drawing, mapper, isSelected),
  text: ({ ctx, drawing, mapper, isSelected }) => renderText(ctx, drawing, mapper, isSelected),
  priceRange: ({ ctx, drawing, mapper, isSelected }) => renderPriceRange(ctx, drawing, mapper, isSelected),
  ellipse: ({ ctx, drawing, mapper, isSelected }) => renderEllipse(ctx, drawing, mapper, isSelected),
  ruler: ({ ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel }) =>
    renderRuler(ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel),
  area: ({ ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel }) =>
    renderArea(ctx, drawing, mapper, isSelected, colors, themeColors, barsLabel),
  fibonacci: ({ ctx, drawing, mapper, isSelected, chartHeight, chartWidth, themeColors }) =>
    renderFibonacci(ctx, drawing, mapper, isSelected, chartHeight, chartWidth, themeColors),
  ray: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderRay(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  horizontalLine: ({ ctx, drawing, mapper, isSelected, chartWidth }) => renderHorizontalLine(ctx, drawing, mapper, isSelected, chartWidth),
  verticalLine: ({ ctx, drawing, mapper, isSelected, chartHeight }) => renderVerticalLine(ctx, drawing, mapper, isSelected, chartHeight),
  channel: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderChannel(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  trendLine: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderTrendLine(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  pitchfork: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderPitchfork(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  gannFan: ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }) => renderGannFan(ctx, drawing, mapper, isSelected, chartWidth, chartHeight),
  longPosition: renderPositionDrawing,
  shortPosition: renderPositionDrawing,
};

const renderSingleDrawing = (context: DrawingToRender): void => {
  const { ctx, drawing, mapper, isSelected } = context;
  if (!drawing.visible) return;
  const render = DRAWING_RENDERERS[drawing.type] as (context: DrawingToRender) => void;
  render(context);
  if (isSelected) renderDrawingHandles(ctx, drawing, mapper);
};

const renderSnapIndicator = (ctx: CanvasRenderingContext2D, snap: OHLCSnapIndicator, themeColors?: ChartThemeColors): void => {
  ctx.save();

  ctx.beginPath();
  ctx.arc(snap.x, snap.y, SNAP_INDICATOR_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = themeColors?.drawing?.snapIndicator ?? SNAP_INDICATOR_COLOR;
  ctx.fill();

  ctx.font = SNAP_LABEL_FONT;
  ctx.fillStyle = themeColors?.drawing?.snapLabel ?? SNAP_LABEL_COLOR;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(OHLC_LABELS[snap.ohlcType], snap.x + SNAP_LABEL_OFFSET_X, snap.y + SNAP_LABEL_OFFSET_Y);

  ctx.restore();
};

export interface UseDrawingsRendererResult {
  render: () => void;
  getClickedTicketButton: (x: number, y: number) => { drawingId: string; rect: { x: number; y: number; width: number; height: number } } | null;
}

const DEFAULT_RISK_WARNING_THRESHOLD_PCT = 2;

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
  const klinesRef = useRef(klines);
  klinesRef.current = klines;
  const resolveRef = useRef(createDrawingResolver());
  const { t } = useTranslation();
  const barsLabel = t('chart.drawingToolbar.bars');
  // Populated per-frame by the renderer; consumed by `useChartInteraction`
  // through `getClickedTicketButton`. Kept on a ref so the renderer can
  // mutate it without forcing a React re-render — the canvas already
  // re-paints when drawings change.
  const ticketButtonsRef = useRef<Array<{ drawingId: string; rect: { x: number; y: number; width: number; height: number } }>>([]);

  // Inputs for the Risk % readout on long/short projection drawings.
  // Read here (one place) so the renderer doesn't need its own
  // subscription, and so the renderer stays pure / sync. The values
  // change relatively infrequently (wallet balance from socket-driven
  // patches; sizePercent on slider drag; leverage on Binance config
  // change), so the chart auto-repaints via the existing markDirty
  // signal when any of them tick. Refs avoid recreating `render` on
  // every value change.
  const { activeWallet } = useActiveWallet();
  const walletFees = useWalletFees(activeWallet?.id, activeWallet?.marketType ?? 'FUTURES');
  const takerRateRef = useRef(walletFees.taker);
  takerRateRef.current = walletFees.taker;
  const balanceRef = useRef(0);
  balanceRef.current = parseFloat(activeWallet?.currentBalance ?? '0');
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);
  const sizePercentRef = useRef(sizePercent);
  sizePercentRef.current = sizePercent;
  const isCustomSymbol = useIsCustomSymbol(symbol);
  const { data: symbolLeverage } = trpc.futuresTrading.getSymbolLeverage.useQuery(
    { walletId: activeWallet?.id ?? '', symbol },
    { enabled: !!activeWallet?.id && !!symbol && !isCustomSymbol, staleTime: 60_000 },
  );
  const leverageRef = useRef(1);
  leverageRef.current = symbolLeverage?.leverage ?? 1;
  const [warningThresholdPct] = useUIPref('riskWarningThresholdPct', DEFAULT_RISK_WARNING_THRESHOLD_PCT);
  const warningThresholdRef = useRef(warningThresholdPct);
  warningThresholdRef.current = warningThresholdPct;

  // Repaint when any risk input changes — without this, the on-chart
  // Risk% label wouldn't update as the ticket slider moves.
  useEffect(() => {
    if (manager) manager.markDirty('overlays');
  }, [manager, balanceRef.current, sizePercent, leverageRef.current, warningThresholdPct]);
  useEffect(() => {
    if (!manager || !symbol) return;
    const key = `${symbol}:${interval}`;
    const unsubscribe = useDrawingStore.subscribe((state, prevState) => {
      const curr = state.drawingsByKey[key];
      const prev = prevState.drawingsByKey[key];
      if (curr !== prev) manager.markDirty('overlays');
    });
    return unsubscribe;
  }, [manager, symbol, interval]);

  const render = useCallback((): void => {
    if (!manager) return;

    const ctx = manager.getContext();
    const dimensions = manager.getDimensions();
    if (!ctx || !dimensions) return;

    const store = useDrawingStore.getState();
    const rawDrawings = store.getDrawingsForSymbol(symbol, interval);
    const pendingDrawing = pendingDrawingRef.current;
    const snapIndicator = lastSnapRef.current;

    if (rawDrawings.length === 0 && !pendingDrawing && !snapIndicator) return;

    const currentKlines = klinesRef.current;
    const selectedId = store.selectedDrawingId;
    const mapper = createDrawingMapper(manager);
    const viewport = manager.getViewport();

    const visibleDrawings = [...rawDrawings]
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((drawing) => resolveRef.current(drawing, currentKlines))
      .filter((drawing) => drawing.visible && isDrawingInViewport(drawing, viewport));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, dimensions.chartWidth, dimensions.chartHeight);
    ctx.clip();

    const getRiskContext = (entryPrice: number, stopLossPrice: number): PositionRiskContext | null => {
      const { exposurePercent } = computePositionRisk({
        entryPrice,
        stopLossPrice,
        sizePercent: sizePercentRef.current,
        balance: balanceRef.current,
        leverage: leverageRef.current,
        takerRate: takerRateRef.current,
      });
      if (!Number.isFinite(exposurePercent)) return null;
      return { exposurePercent, warningThresholdPct: warningThresholdRef.current };
    };

    const frame: DrawingFrame = {
      ctx,
      mapper,
      chartWidth: dimensions.chartWidth,
      chartHeight: dimensions.chartHeight,
      colors,
      themeColors,
      barsLabel,
      getRiskContext,
    };

    ticketButtonsRef.current = [];
    for (const drawing of visibleDrawings) {
      const ticketButton: TicketButtonRef = { x: 0, y: 0, width: 0, height: 0 };
      renderSingleDrawing({ ...frame, drawing, isSelected: drawing.id === selectedId, ticketButton });
      if (ticketButton.width > 0) ticketButtonsRef.current.push({ drawingId: drawing.id, rect: ticketButton });
    }

    if (pendingDrawing) renderSingleDrawing({ ...frame, drawing: pendingDrawing, isSelected: false });

    ctx.restore();

    for (const drawing of visibleDrawings) {
      if (drawing.type === 'horizontalLine') renderHorizontalLineTag(ctx, drawing, mapper, dimensions.chartWidth, dimensions.chartHeight);
    }

    if (snapIndicator) {
      renderSnapIndicator(ctx, snapIndicator, themeColors);
    }
  }, [manager, symbol, interval, colors, themeColors, barsLabel, pendingDrawingRef, lastSnapRef]);

  const getClickedTicketButton = useCallback(
    (x: number, y: number): { drawingId: string; rect: { x: number; y: number; width: number; height: number } } | null => {
      for (const entry of ticketButtonsRef.current) {
        const r = entry.rect;
        if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return entry;
      }
      return null;
    },
    [],
  );

  return { render, getClickedTicketButton };
};
