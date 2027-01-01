import type { Order } from '@marketmind/types';
import { isOrderLong, isOrderPending } from '@marketmind/utils';
import type { useSlTpPlacementMode } from '@renderer/hooks/useSlTpPlacementMode';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_COLORS, ORDER_LINE_LAYOUT } from '@shared/constants';
import { mapExecutionToOrder } from '../executionToOrder';
import { exitLineColor } from '../exitLevel';
import { drawInfoTag, type TagDirection } from '../infoTag';
import { netPercentAtPrice } from '../netResultAtPrice';
import { directionOnScreen, drawHorizontalLine, positionLineColor, setStandardFont } from '../orderLineDrawing';
import type { BackendExecution, ExitType } from '../orderLineTypes';
import { formatSignedPercent } from '../signedPercent';
import type { useOrderDragHandler } from '../useOrderDragHandler';
import type { OrderPreview } from './chartInteractionTypes';

const PREVIEW_LINE_WIDTH = 2;
const PREVIEW_LINE_ALPHA = 0.8;
const NEW_ORDER_LINE_ALPHA = 0.5;
const NEW_ORDER_PRICE_DECIMALS = 2;
const SPACE_FOR_HALF_THE_TAG = (ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH) / 2;

interface TagColors {
  background: string;
  text: string;
}

interface PricePreview {
  price: number;
  label: string;
  color: string;
  lineAlpha?: number;
  icon?: 'shield';
  direction?: TagDirection;
  staysInsideChart?: boolean;
}

const drawPricePreview = (manager: CanvasManager, tagColors: TagColors, preview: PricePreview): void => {
  const ctx = manager.getContext();
  const dimensions = manager.getDimensions();
  if (!ctx || !dimensions) return;

  const { price, label, color, lineAlpha = PREVIEW_LINE_ALPHA, icon = null, direction = null, staysInsideChart = false } = preview;
  const y = manager.priceToY(price);
  const lowestTagY = dimensions.chartHeight - SPACE_FOR_HALF_THE_TAG;
  const tagY = staysInsideChart ? Math.min(Math.max(y, SPACE_FOR_HALF_THE_TAG), lowestTagY) : y;

  ctx.save();
  ctx.globalAlpha = lineAlpha;
  drawHorizontalLine({ ctx, y, chartWidth: dimensions.chartWidth, color, lineWidth: PREVIEW_LINE_WIDTH });
  ctx.globalAlpha = 1;
  setStandardFont(ctx);
  drawInfoTag({
    ctx,
    text: label,
    y: tagY,
    borderColor: color,
    bgColor: tagColors.background,
    textColor: tagColors.text,
    hasCloseButton: false,
    closeButtonRef: null,
    icon,
    isLoading: false,
    timestamp: 0,
    inlineSlTp: null,
    direction,
  });
  ctx.restore();
};

const exitPreview = (type: ExitType, price: number, entries: Order[]): PricePreview => {
  const resultPercent = netPercentAtPrice(entries, price);
  return {
    price,
    color: exitLineColor(type, resultPercent >= 0),
    label: `${type === 'stopLoss' ? 'SL' : 'TP'} ${formatChartPrice(price)} (${formatSignedPercent(resultPercent)})`,
  };
};

const entryPreview = (manager: CanvasManager, isLong: boolean, price: number): PricePreview => ({
  price,
  color: positionLineColor(isLong),
  label: `${isLong ? 'L' : 'S'} ${formatChartPrice(price)}`,
  direction: directionOnScreen(isLong, manager),
});

export const renderDragPreview = (
  manager: CanvasManager,
  orderDragHandler: ReturnType<typeof useOrderDragHandler>,
  tagColors: TagColors,
): void => {
  const { isDragging, dragType, draggedOrder } = orderDragHandler;
  const price = orderDragHandler.getPreviewPrice();
  if (!isDragging || !draggedOrder || price === null) return;

  const exitType = dragType === 'stopLoss' ? 'stopLoss' : 'takeProfit';
  const preview = dragType === 'entry' && isOrderPending(draggedOrder)
    ? entryPreview(manager, isOrderLong(draggedOrder), price)
    : exitPreview(exitType, price, orderDragHandler.getPositionEntries());
  drawPricePreview(manager, tagColors, { ...preview, staysInsideChart: true });
};

export const renderSlTpPreview = (
  manager: CanvasManager,
  slTpPlacement: ReturnType<typeof useSlTpPlacementMode>,
  executions: BackendExecution[],
  tagColors: TagColors,
): void => {
  const price = slTpPlacement.previewPriceRef.current;
  if (!slTpPlacement.active || price === null) return;

  const execution = executions.find(({ id }) => id === slTpPlacement.executionId);
  const entries = execution ? [mapExecutionToOrder(execution, '')] : [];
  drawPricePreview(manager, tagColors, exitPreview(slTpPlacement.type === 'stopLoss' ? 'stopLoss' : 'takeProfit', price, entries));
};

interface TrailingStopPreview {
  manager: CanvasManager;
  isPlacementActive: boolean;
  price: number | null;
  tagColors: TagColors;
}

export const renderTsPreview = ({ manager, isPlacementActive, price, tagColors }: TrailingStopPreview): void => {
  if (!isPlacementActive || price === null) return;
  drawPricePreview(manager, tagColors, {
    price,
    color: ORDER_LINE_COLORS.TRAILING_STOP_LINE,
    label: `TS ${formatChartPrice(price)}`,
    icon: 'shield',
  });
};

interface NewOrderPreview {
  manager: CanvasManager;
  preview: OrderPreview;
  tagColors: TagColors;
  reductionLabel: string | null;
}

export const renderOrderPreview = ({ manager, preview, tagColors, reductionLabel }: NewOrderPreview): void => {
  const isLong = preview.type === 'long';
  const priceText = preview.price.toFixed(NEW_ORDER_PRICE_DECIMALS);
  drawPricePreview(manager, tagColors, {
    price: preview.price,
    color: positionLineColor(isLong),
    label: reductionLabel ? `${reductionLabel} · ${priceText}` : priceText,
    lineAlpha: NEW_ORDER_LINE_ALPHA,
    direction: directionOnScreen(isLong, manager),
  });
};
