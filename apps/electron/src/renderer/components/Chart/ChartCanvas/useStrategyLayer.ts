import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import type { Kline, MarketType } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { useStrategyName } from '@renderer/hooks/useStrategyName';
import { useStrategySignals } from '@renderer/hooks/useStrategySignals';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { findPatternHitAtPosition } from './renderers/renderCandlePatterns';
import { renderArmingLevels, renderStrategySignals, type StrategySignalDraw } from './renderers/renderStrategySignals';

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

export interface StrategyLayer {
  render: () => void;
  hasSignals: () => boolean;
  signalAt: (x: number, y: number) => StrategySignal | null;
  openSignalAt: (point: Point, anchor: Point) => boolean;
  selected: { signal: StrategySignal; anchor: Point } | null;
  closeSelected: () => void;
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
  const [selected, setSelected] = useState<StrategyLayer['selected']>(null);

  const indexByOpenTime = useMemo(
    () => (signals.length === 0 ? new Map<number, number>() : new Map(klines.map(({ openTime }, index) => [openTime, index]))),
    [klines, signals],
  );

  const labelOf = useCallback(
    ({ direction, strategyId }: ArmingLevel, price: string) =>
      t(`chart.strategies.arming.${direction}`, { price, strategy: strategyName(strategyId) }),
    [strategyName, t],
  );

  const render = useCallback(() => {
    drawsRef.current.length = 0;
    const ctx = manager?.getContext();
    if (!manager || !ctx || signals.length + arming.length === 0) return;
    ctx.save();
    renderStrategySignals({ ctx, manager, colors }, { signals, indexByOpenTime, draws: drawsRef.current });
    renderArmingLevels({ ctx, manager, colors }, { arming, labelOf });
    ctx.restore();
  }, [arming, colors, indexByOpenTime, labelOf, manager, signals]);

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
      if (signal) setSelected({ signal, anchor });
      return signal !== null;
    },
    [signalAt],
  );

  const hasSignals = useCallback(() => drawsRef.current.length > 0, []);
  const closeSelected = useCallback(() => setSelected(null), []);

  return useMemo(
    () => ({ render, hasSignals, signalAt, openSignalAt, selected, closeSelected }),
    [closeSelected, hasSignals, openSignalAt, render, selected, signalAt],
  );
};
