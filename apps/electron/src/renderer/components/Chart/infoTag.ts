import { drawBotIcon, drawShieldIcon } from '@renderer/utils/canvas/canvasIcons';
import { drawPillOutlineOpenOnLeft, drawPillPath } from '@renderer/utils/canvas/pillPath';
import { ORDER_LINE_ANIMATION, ORDER_LINE_COLORS, ORDER_LINE_LAYOUT } from '@shared/constants';
import { SLTP_BUTTON, type ScreenBox } from './orderLineTypes';

const { LABEL_PADDING, LABEL_HEIGHT, CLOSE_BUTTON_SIZE, ICON_SIZE, TEXT_BASELINE_OFFSET } = ORDER_LINE_LAYOUT;

const LEADING_BUTTON_SPACE = CLOSE_BUTTON_SIZE + ORDER_LINE_LAYOUT.CLOSE_BUTTON_MARGIN;
const ICON_SPACE = ICON_SIZE + ORDER_LINE_LAYOUT.ICON_MARGIN;
const DIRECTION_TRIANGLE_SIZE = 7;
const DIRECTION_TRIANGLE_GAP = 4;
const DIRECTION_SPACE = DIRECTION_TRIANGLE_SIZE + DIRECTION_TRIANGLE_GAP;
const SPINNER_LINE_WIDTH = 1.5;
const SPINNER_INSET = 2;
const PADDING_AFTER_INLINE_BUTTONS = 1;

type CornerRadii = [topLeft: number, topRight: number, bottomRight: number, bottomLeft: number];

const BUTTON_RADIUS = SLTP_BUTTON.BORDER_RADIUS;
const ROUNDED: CornerRadii = [BUTTON_RADIUS, BUTTON_RADIUS, BUTTON_RADIUS, BUTTON_RADIUS];
const ROUNDED_ON_LEFT: CornerRadii = [BUTTON_RADIUS, 0, 0, BUTTON_RADIUS];
const ROUNDED_ON_RIGHT: CornerRadii = [0, BUTTON_RADIUS, BUTTON_RADIUS, 0];

export type TagDirection = 'up' | 'down';

export interface SquareButton {
  x: number;
  y: number;
  size: number;
}

interface InlineSlTpButtons {
  showSl: boolean;
  showTp: boolean;
  slButtonRef?: ScreenBox | null;
  tpButtonRef?: ScreenBox | null;
}

export const newLeadingButton = (): SquareButton => ({ x: 0, y: 0, size: CLOSE_BUTTON_SIZE });

export const drawInfoTagFlash = (
  ctx: CanvasRenderingContext2D,
  tagSize: { width: number; height: number },
  y: number,
  flashAlpha: number
): void => {
  if (flashAlpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = flashAlpha;
  ctx.fillStyle = ORDER_LINE_COLORS.FLASH_OVERLAY;
  drawPillPath(
    ctx,
    0,
    y - tagSize.height / 2,
    tagSize.width,
    tagSize.height,
    ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
    'left',
  );
  ctx.fill();
  ctx.restore();
};

const drawSpinner = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  timestamp: number
): void => {
  const startAngle = timestamp * ORDER_LINE_ANIMATION.SPINNER_SPEED;
  ctx.strokeStyle = ORDER_LINE_COLORS.SPINNER_COLOR;
  ctx.lineWidth = SPINNER_LINE_WIDTH;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, startAngle, startAngle + ORDER_LINE_ANIMATION.SPINNER_ARC_LENGTH);
  ctx.stroke();
};

const drawDirectionTriangle = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  direction: TagDirection,
  color: string,
): void => {
  const half = DIRECTION_TRIANGLE_SIZE / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  if (direction === 'up') {
    ctx.moveTo(x + half, y - half);
    ctx.lineTo(x + DIRECTION_TRIANGLE_SIZE, y + half);
    ctx.lineTo(x, y + half);
  } else {
    ctx.moveTo(x, y - half);
    ctx.lineTo(x + DIRECTION_TRIANGLE_SIZE, y - half);
    ctx.lineTo(x + half, y + half);
  }
  ctx.closePath();
  ctx.fill();
};

const drawCloseCross = (ctx: CanvasRenderingContext2D, y: number, color: string): void => {
  const { CLOSE_CROSS_PADDING } = ORDER_LINE_LAYOUT;
  const left = LABEL_PADDING + CLOSE_CROSS_PADDING;
  const right = LABEL_PADDING + CLOSE_BUTTON_SIZE - CLOSE_CROSS_PADDING;
  const top = y - CLOSE_BUTTON_SIZE / 2 + CLOSE_CROSS_PADDING;
  const bottom = y + CLOSE_BUTTON_SIZE / 2 - CLOSE_CROSS_PADDING;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(right, bottom);
  ctx.moveTo(right, top);
  ctx.lineTo(left, bottom);
  ctx.stroke();
};

const drawActionsDots = (ctx: CanvasRenderingContext2D, y: number, color: string): void => {
  const centerX = LABEL_PADDING + CLOSE_BUTTON_SIZE / 2;
  ctx.fillStyle = color;
  for (let row = -1; row <= 1; row++) {
    ctx.beginPath();
    ctx.arc(centerX, y + row * ORDER_LINE_LAYOUT.ACTIONS_DOT_SPACING, ORDER_LINE_LAYOUT.ACTIONS_DOT_RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }
};

const drawLeadingButton = (
  ctx: CanvasRenderingContext2D,
  button: SquareButton,
  glyph: 'cross' | 'dots',
  y: number,
  color: string,
  isLoading: boolean,
  timestamp: number,
): void => {
  if (isLoading) drawSpinner(ctx, LABEL_PADDING + CLOSE_BUTTON_SIZE / 2, y, CLOSE_BUTTON_SIZE / 2 - SPINNER_INSET, timestamp);
  else if (glyph === 'cross') drawCloseCross(ctx, y, color);
  else drawActionsDots(ctx, y, color);

  button.x = LABEL_PADDING;
  button.y = y - CLOSE_BUTTON_SIZE / 2;
  button.size = CLOSE_BUTTON_SIZE;
};

const drawInlineButton = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  background: string,
  radii: CornerRadii,
  hitArea: ScreenBox | null | undefined,
): void => {
  const top = y - SLTP_BUTTON.HEIGHT / 2;
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(x, top, SLTP_BUTTON.WIDTH, SLTP_BUTTON.HEIGHT, radii);
  ctx.fill();
  ctx.fillStyle = SLTP_BUTTON.TEXT_COLOR;
  ctx.fillText(text, x + SLTP_BUTTON.WIDTH / 2, y + TEXT_BASELINE_OFFSET);
  if (!hitArea) return;
  hitArea.x = x;
  hitArea.y = top;
  hitArea.width = SLTP_BUTTON.WIDTH;
  hitArea.height = SLTP_BUTTON.HEIGHT;
};

const drawInlineSlTpButtons = (
  ctx: CanvasRenderingContext2D,
  { showSl, showTp, slButtonRef, tpButtonRef }: InlineSlTpButtons,
  x: number,
  y: number,
): void => {
  const areJoined = showSl && showTp;
  ctx.save();
  ctx.font = `${SLTP_BUTTON.FONT_SIZE}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  if (showSl) drawInlineButton(ctx, 'SL', x, y, SLTP_BUTTON.SL_BG, areJoined ? ROUNDED_ON_LEFT : ROUNDED, slButtonRef);
  if (showTp) drawInlineButton(ctx, 'TP', showSl ? x + SLTP_BUTTON.WIDTH : x, y, SLTP_BUTTON.TP_BG, areJoined ? ROUNDED_ON_RIGHT : ROUNDED, tpButtonRef);
  ctx.restore();
};

const inlineButtonsWidth = ({ showSl, showTp }: InlineSlTpButtons): number => {
  const buttonCount = Number(showSl) + Number(showTp);
  return buttonCount === 0 ? 0 : SLTP_BUTTON.GAP + buttonCount * SLTP_BUTTON.WIDTH;
};

export const drawInfoTag = (
  ctx: CanvasRenderingContext2D,
  text: string,
  y: number,
  borderColor: string,
  bgColor: string,
  textColor: string,
  hasCloseButton = false,
  closeButtonRef?: SquareButton | null,
  icon: 'bot' | 'shield' | null = null,
  isLoading = false,
  timestamp = 0,
  inlineSlTp: InlineSlTpButtons | null = null,
  direction: TagDirection | null = null,
  actionsButtonRef?: SquareButton | null,
): { width: number; height: number } => {
  const actionsButton = closeButtonRef ? null : actionsButtonRef;
  const hasLeadingButton = hasCloseButton || Boolean(actionsButton);
  const iconX = LABEL_PADDING + (hasLeadingButton ? LEADING_BUTTON_SPACE : 0);
  const directionX = iconX + (icon ? ICON_SPACE : 0);
  const textX = directionX + (direction ? DIRECTION_SPACE : 0);
  const textWidth = ctx.measureText(text).width;
  const tagWidth = textX + textWidth + (inlineSlTp ? inlineButtonsWidth(inlineSlTp) + PADDING_AFTER_INLINE_BUTTONS : LABEL_PADDING);
  const top = y - LABEL_HEIGHT / 2;

  ctx.save();

  ctx.fillStyle = bgColor;
  drawPillPath(ctx, 0, top, tagWidth, LABEL_HEIGHT, ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS, 'left');
  ctx.fill();

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH;
  drawPillOutlineOpenOnLeft(ctx, 0, top, tagWidth, LABEL_HEIGHT, ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS);
  ctx.stroke();

  if (hasCloseButton && closeButtonRef) drawLeadingButton(ctx, closeButtonRef, 'cross', y, textColor, isLoading, timestamp);
  else if (actionsButton) drawLeadingButton(ctx, actionsButton, 'dots', y, textColor, isLoading, timestamp);

  if (icon === 'bot') drawBotIcon(ctx, iconX, y - ICON_SIZE / 2, ICON_SIZE);
  else if (icon === 'shield') drawShieldIcon(ctx, iconX, y - ICON_SIZE / 2 - 1, ICON_SIZE);

  if (direction) drawDirectionTriangle(ctx, directionX, y, direction, textColor);

  ctx.fillStyle = textColor;
  ctx.fillText(text, textX, y + TEXT_BASELINE_OFFSET);

  if (inlineSlTp) drawInlineSlTpButtons(ctx, inlineSlTp, textX + textWidth + SLTP_BUTTON.GAP, y);

  ctx.restore();
  return { width: tagWidth, height: LABEL_HEIGHT };
};
