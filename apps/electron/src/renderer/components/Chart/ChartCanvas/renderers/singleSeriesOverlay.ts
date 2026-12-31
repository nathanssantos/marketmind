import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { ValueSeries } from '../../seriesValues';
import { queueLastValueTag } from './overlaySeries';
import { firstVisibleIndex, visibleEndIndex } from './priceArea';
import { primarySeriesOf, textParam, type GenericRenderer, type GenericRendererInput } from './types';

interface SingleSeriesOverlay {
  defaultColor: string;
  applyStyle: (ctx: CanvasRenderingContext2D, color: string, input: GenericRendererInput) => void;
  draw: (ctx: CanvasRenderingContext2D, manager: CanvasManager, series: ValueSeries, visibleStart: number, visibleEnd: number) => void;
}

export const singleSeriesOverlay = ({ defaultColor, applyStyle, draw }: SingleSeriesOverlay): GenericRenderer =>
  ({ manager }, input) => {
    const canvasCtx = manager.getContext();
    const series = primarySeriesOf(input);
    if (!canvasCtx || !series) return;

    const viewport = manager.getViewport();
    const visibleStart = firstVisibleIndex(viewport);
    const visibleEnd = visibleEndIndex(viewport, manager.getKlines().length);
    if (visibleEnd <= visibleStart) return;

    const color = textParam(input, 'color') ?? defaultColor;
    applyStyle(canvasCtx, color, input);
    draw(canvasCtx, manager, series, visibleStart, visibleEnd);
    queueLastValueTag(manager, series, visibleStart, visibleEnd, color);
  };
