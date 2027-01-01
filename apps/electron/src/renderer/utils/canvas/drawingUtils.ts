export const clearCanvas = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void => {
  ctx.clearRect(0, 0, width, height);
};

interface RectToDraw {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  width: number;
  height: number;
  fillStyle: string;
}

export const drawRect = ({ ctx, x, y, width, height, fillStyle }: RectToDraw): void => {
  ctx.fillStyle = fillStyle;
  ctx.fillRect(x, y, width, height);
};

interface LineToDraw {
  ctx: CanvasRenderingContext2D;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeStyle: string;
  lineWidth?: number;
}

export const drawLine = ({ ctx, x1, y1, x2, y2, strokeStyle, lineWidth = 1 }: LineToDraw): void => {
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
};

interface TextToDraw {
  ctx: CanvasRenderingContext2D;
  text: string;
  x: number;
  y: number;
  fillStyle: string;
  font?: string;
  textAlign?: CanvasTextAlign;
  textBaseline?: CanvasTextBaseline;
}

export const drawText = ({
  ctx,
  text,
  x,
  y,
  fillStyle,
  font = '12px sans-serif',
  textAlign = 'left',
  textBaseline = 'top',
}: TextToDraw): void => {
  ctx.save();
  ctx.fillStyle = fillStyle;
  ctx.font = font;
  ctx.textAlign = textAlign;
  ctx.textBaseline = textBaseline;
  ctx.fillText(text, x, y);
  ctx.restore();
};

export const setupCanvas = (
  canvas: HTMLCanvasElement,
  devicePixelRatio: number = window.devicePixelRatio || 1,
): CanvasRenderingContext2D | null => {
  const ctx = canvas.getContext('2d');
  
  if (!ctx) return null;

  const parent = canvas.parentElement;
  if (!parent) return ctx;

  const parentRect = parent.getBoundingClientRect();
  
  canvas.width = parentRect.width * devicePixelRatio;
  canvas.height = parentRect.height * devicePixelRatio;
  
  canvas.style.width = `${parentRect.width}px`;
  canvas.style.height = `${parentRect.height}px`;
  
  ctx.scale(devicePixelRatio, devicePixelRatio);
  
  return ctx;
};

interface GridToDraw {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  horizontalLines: number;
  verticalLines: number;
  strokeStyle: string;
  lineWidth?: number;
}

export const drawGrid = ({ ctx, width, height, horizontalLines, verticalLines, strokeStyle, lineWidth = 1 }: GridToDraw): void => {
  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();

  const horizontalSpacing = height / (horizontalLines + 1);
  for (let i = 1; i <= horizontalLines; i++) {
    const y = i * horizontalSpacing;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }

  const verticalSpacing = width / (verticalLines + 1);
  for (let i = 1; i <= verticalLines; i++) {
    const x = i * verticalSpacing;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }

  ctx.stroke();
  ctx.restore();
};
