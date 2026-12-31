import type { CoordinateMapper, HighlighterDrawing, PencilDrawing } from '@marketmind/chart-studies';
import { resolveDrawingIndex } from '@marketmind/chart-studies';

export const strokeFreehandPath = (
  ctx: CanvasRenderingContext2D,
  points: (PencilDrawing | HighlighterDrawing)['points'],
  mapper: CoordinateMapper,
): void => {
  const path = points.map(({ index, price, time }) => ({
    x: mapper.indexToCenterX(resolveDrawingIndex(index, time, mapper)),
    y: mapper.priceToY(price),
  }));
  const first = path[0];
  const last = path[path.length - 1];
  if (!first || !last) return;

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < path.length - 1; i++) {
    const current = path[i];
    const next = path[i + 1];
    if (!current || !next) continue;
    ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
  }
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
};
