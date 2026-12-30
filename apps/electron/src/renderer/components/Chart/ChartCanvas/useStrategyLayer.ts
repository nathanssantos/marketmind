import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { Kline, MarketType } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { useStrategyName } from '@renderer/hooks/useStrategyName';
import { useStrategySignals } from '@renderer/hooks/useStrategySignals';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { findPatternHitAtPosition } from './renderers/renderCandlePatterns';
import {
  findMarkAt,
  renderArmingLevels,
  renderStrategySignals,
  type StrategyMark,
  type StrategySignalDraw,
} from './renderers/renderStrategySignals';

interface Point {
  x: number;
  y: number;
}

interface UseStrategyLayerOptions {
  panelId: string | undefined;
  symbol: string | undefined;
  timeframe: string;
  marketType: MarketType | undefined;
  visible: boolean;
  manager: CanvasManager | null;
  klines: Kline[];
  colors: ChartThemeColors;
}

interface HoveredMark {
  label: string;
  anchor: { x: number; y: number; width: number; height: number };
}

export interface StrategyLayer {
  render: () => void;
  hasMarks: () => boolean;
  signalAt: (x: number, y: number) => StrategySignal | null;
  openSignalAt: (point: Point, anchor: Point) => boolean;
  selected: { signal: StrategySignal; anchor: Point } | null;
  closeSelected: () => void;
  hovered: HoveredMark | null;
  hoverAt: (point: Point | null, canvasOrigin?: Point) => void;
}

export const useStrategyLayer = ({
  manager,
  klines,
  colors,
  ...request
}: UseStrategyLayerOptions): StrategyLayer => {
  const { t } = useTranslation();
  const strategyName = useStrategyName();
  const { signals, arming } = useStrategySignals(request);
  const drawsRef = useRef<StrategySignalDraw[]>([]);
  const marksRef = useRef<StrategyMark[]>([]);
  const hoveredKeyRef = useRef<string | null>(null);
  const [hovered, setHovered] = useState<HoveredMark | null>(null);
  const [selected, setSelected] = useState<StrategyLayer['selected']>(null);

  const indexByOpenTime = useMemo(
    () => (signals.length === 0 ? new Map<number, number>() : new Map(klines.map(({ openTime }, index) => [openTime, index]))),
    [klines, signals],
  );

  const selectedId = selected?.signal.id ?? null;

  const labelOf = useCallback(
    ({ direction }: ArmingLevel, price: string) => t(`chart.strategies.arming.${direction}`, { price }),
    [t],
  );

  const render = useCallback(() => {
    drawsRef.current.length = 0;
    marksRef.current.length = 0;
    const ctx = manager?.getContext();
    if (!manager || !ctx || signals.length + arming.length === 0) return;
    ctx.save();
    const marks = marksRef.current;
    renderStrategySignals({ ctx, manager, colors }, { signals, indexByOpenTime, draws: drawsRef.current, marks, selectedId });
    renderArmingLevels({ ctx, manager, colors }, { arming, marks, labelOf });
    ctx.restore();
  }, [arming, colors, indexByOpenTime, labelOf, manager, selectedId, signals]);

  useEffect(() => {
    manager?.markDirty('overlays');
  }, [manager, render]);

  const signalAt = useCallback(
    (x: number, y: number) => findPatternHitAtPosition(drawsRef.current, x, y)?.signal ?? null,
    [],
  );

  const openSignalAt = useCallback(
    ({ x, y }: Point, anchor: Point) => {
      const signal = signalAt(x, y);
      if (!signal) return false;
      setSelected({ signal, anchor });
      hoveredKeyRef.current = null;
      setHovered(null);
      return true;
    },
    [signalAt],
  );

  const hoverAt = useCallback(
    (point: Point | null, canvasOrigin: Point = { x: 0, y: 0 }) => {
      const mark = point && findMarkAt(marksRef.current, point.x, point.y);
      const key = mark && [mark.left, mark.top, mark.right, mark.bottom, ...mark.strategyIds].join(':');
      if (key === hoveredKeyRef.current) return;
      hoveredKeyRef.current = key;
      setHovered(
        mark && {
          label: mark.strategyIds.map(strategyName).join('\n'),
          anchor: {
            x: canvasOrigin.x + mark.left,
            y: canvasOrigin.y + mark.top,
            width: mark.right - mark.left,
            height: mark.bottom - mark.top,
          },
        },
      );
    },
    [strategyName],
  );

  const hasMarks = useCallback(() => marksRef.current.length > 0, []);
  const closeSelected = useCallback(() => setSelected(null), []);

  return useMemo(
    () => ({ render, hasMarks, signalAt, openSignalAt, selected, closeSelected, hovered, hoverAt }),
    [closeSelected, hasMarks, hoverAt, hovered, openSignalAt, render, selected, signalAt],
  );
};
