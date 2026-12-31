type FlatEdge = 'left' | 'right';

const traceRightRoundedEdges = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const cornerRadius = Math.min(radius, height / 2);
  const right = x + width;
  const bottom = y + height;
  ctx.moveTo(x, y);
  ctx.lineTo(right - cornerRadius, y);
  ctx.arcTo(right, y, right, y + cornerRadius, cornerRadius);
  ctx.lineTo(right, bottom - cornerRadius);
  ctx.arcTo(right, bottom, right - cornerRadius, bottom, cornerRadius);
  ctx.lineTo(x, bottom);
};

const traceLeftRoundedEdges = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const cornerRadius = Math.min(radius, height / 2);
  const right = x + width;
  const bottom = y + height;
  ctx.moveTo(right, y);
  ctx.lineTo(x + cornerRadius, y);
  ctx.arcTo(x, y, x, y + cornerRadius, cornerRadius);
  ctx.lineTo(x, bottom - cornerRadius);
  ctx.arcTo(x, bottom, x + cornerRadius, bottom, cornerRadius);
  ctx.lineTo(right, bottom);
};

export const drawPillPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  flatEdge: FlatEdge,
): void => {
  ctx.beginPath();
  if (flatEdge === 'left') traceRightRoundedEdges(ctx, x, y, width, height, radius);
  else traceLeftRoundedEdges(ctx, x, y, width, height, radius);
  ctx.closePath();
};

export const drawPillOutlineOpenOnLeft = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  ctx.beginPath();
  traceRightRoundedEdges(ctx, x, y, width, height, radius);
};
