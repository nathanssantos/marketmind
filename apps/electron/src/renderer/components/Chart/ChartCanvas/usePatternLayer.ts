import type { PatternHit } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { usePatternMarkers } from '@renderer/hooks/usePatternMarkers';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useCallback, useRef, useState } from 'react';
import type { ScreenPoint } from './chartInteractionTypes';
import { findPatternHitAtPosition, renderCandlePatterns, type PatternHitDraw } from './renderers/renderCandlePatterns';
import type { StrategyLayer } from './useStrategyLayer';

interface UsePatternLayerProps {
  panelId: string | undefined;
  klines: Kline[];
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  isVisible: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  strategyLayer: StrategyLayer;
}

export interface SelectedPattern {
  hit: PatternHit;
  anchor: ScreenPoint;
  barTime?: number;
}

interface PatternLayer {
  render: () => void;
  selected: SelectedPattern | null;
  closeSelected: () => void;
  hoverMarks: (event: React.MouseEvent<HTMLCanvasElement>) => void;
  openMark: (event: React.MouseEvent<HTMLCanvasElement>) => void;
}

const pointAtMark = (canvas: HTMLCanvasElement, isOverMark: boolean): void => {
  if ((canvas.dataset['patternCursor'] === 'pointer') === isOverMark) return;
  canvas.style.cursor = isOverMark ? 'pointer' : 'crosshair';
  if (isOverMark) canvas.dataset['patternCursor'] = 'pointer';
  else delete canvas.dataset['patternCursor'];
};

export const usePatternLayer = ({ panelId, klines, manager, colors, isVisible, canvasRef, strategyLayer }: UsePatternLayerProps): PatternLayer => {
  const hits = usePatternMarkers(panelId, klines);
  const drawsRef = useRef<PatternHitDraw[]>([]);
  const [selected, setSelected] = useState<SelectedPattern | null>(null);

  const render = useCallback(() => {
    drawsRef.current.length = 0;
    const ctx = isVisible && hits.length > 0 ? manager?.getContext() : null;
    if (!manager || !ctx) return;
    ctx.save();
    renderCandlePatterns({ ctx, manager, klines, hits, colors, draws: drawsRef.current });
    ctx.restore();
  }, [isVisible, manager, hits, klines, colors]);

  const hoverMarks = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (drawsRef.current.length === 0 && !strategyLayer.hasMarks()) {
      strategyLayer.hoverAt(null);
      pointAtMark(canvas, false);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    strategyLayer.hoverAt(event.buttons === 0 ? { x, y } : null, { x: rect.left, y: rect.top });
    pointAtMark(canvas, Boolean(findPatternHitAtPosition(drawsRef.current, x, y) ?? strategyLayer.signalAt(x, y)));
  }, [strategyLayer, canvasRef]);

  const openMark = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const anchor = { x: event.clientX, y: event.clientY };
    const draw = findPatternHitAtPosition(drawsRef.current, x, y);
    if (draw) setSelected({ hit: draw.hit, anchor, barTime: klines[draw.hit.index]?.openTime });
    if (draw || strategyLayer.openSignalAt({ x, y }, anchor)) event.stopPropagation();
  }, [strategyLayer, canvasRef, klines]);

  const closeSelected = useCallback(() => setSelected(null), []);

  return { render, selected, closeSelected, hoverMarks, openMark };
};
