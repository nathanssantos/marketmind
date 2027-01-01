type FlatEdge = 'left' | 'right';

interface PillBox {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

const traceRightRoundedEdges = ({ ctx, x, y, width, height, radius }: PillBox): void => {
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

interface PillBox {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

const traceLeftRoundedEdges = ({ ctx, x, y, width, height, radius }: PillBox): void => {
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

interface PillPath {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  flatEdge: FlatEdge;
}

export const drawPillPath = ({ ctx, x, y, width, height, radius, flatEdge }: PillPath): void => {
  ctx.beginPath();
  if (flatEdge === 'left') traceRightRoundedEdges({ ctx, x, y, width, height, radius });
  else traceLeftRoundedEdges({ ctx, x, y, width, height, radius });
  ctx.closePath();
};

interface PillOutline {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export const drawPillOutlineOpenOnLeft = ({ ctx, x, y, width, height, radius }: PillOutline): void => {
  ctx.beginPath();
  traceRightRoundedEdges({ ctx, x, y, width, height, radius });
};
