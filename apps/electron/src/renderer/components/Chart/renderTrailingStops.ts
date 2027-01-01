import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_COLORS } from '@shared/constants';
import { dashPattern } from './dashPattern';
import { drawInfoTag, newLeadingButton } from './infoTag';
import { directionOnScreen, drawHorizontalLine, setStandardFont } from './orderLineDrawing';
import type { TrailingStopLine } from './orderLineTypes';
import { recordTag, type RenderContext } from './renderContext';
import { formatSignedPercent } from './signedPercent';
import { layOutTrailingStopTags } from './trailingStopTags';

const LINE_WIDTH = 1.5;
const LINE_DASH = dashPattern({ dash: 6, gap: 4 });
const PERCENT_DECIMALS = 1;

const trailingStopLabel = ({ entryPrice, activationPrice }: TrailingStopLine): string => {
  if (activationPrice === null) return 'TS';
  return `TS (${formatSignedPercent((activationPrice / entryPrice - 1) * 100, PERCENT_DECIMALS)})`;
};

const drawTrailingStopLevel = (rc: RenderContext, activationPrice: number, levelY: number): void => {
  drawHorizontalLine({
    ctx: rc.ctx,
    y: levelY,
    chartWidth: rc.chartWidth,
    color: ORDER_LINE_COLORS.TRAILING_STOP_LINE,
    lineWidth: LINE_WIDTH,
    dash: LINE_DASH,
  });
  rc.priceTags.push({ priceText: formatChartPrice(activationPrice), y: levelY, fillColor: ORDER_LINE_COLORS.TRAILING_STOP_FILL });
};

export const renderTrailingStops = (rc: RenderContext, trailingStopLines: TrailingStopLine[]): void => {
  const { ctx, manager, chartHeight } = rc;
  const tags = layOutTrailingStopTags({
    lines: trailingStopLines,
    priceToY: (price) => manager.priceToY(price),
    chartHeight,
    drawnTags: rc.tagsInDrawOrder,
  });

  for (const { line, levelY, isLevelVisible, tagY } of tags) {
    ctx.save();
    if (isLevelVisible && levelY !== null && line.activationPrice !== null) drawTrailingStopLevel(rc, line.activationPrice, levelY);

    setStandardFont(ctx);
    const closeButton = newLeadingButton();
    const direction = directionOnScreen(line.side === 'LONG', manager);
    const tagSize = drawInfoTag({
      ctx,
      text: trailingStopLabel(line),
      y: tagY,
      borderColor: ORDER_LINE_COLORS.TRAILING_STOP_FILL,
      bgColor: rc.infoTagBg,
      textColor: rc.infoTagText,
      hasCloseButton: true,
      closeButtonRef: closeButton,
      icon: 'shield',
      isLoading: false,
      timestamp: 0,
      inlineSlTp: null,
      direction,
    });
    rc.tsCloseButtons.push({ ...closeButton, tag: recordTag(rc, tagY, tagSize) });
    ctx.restore();
  }
};
