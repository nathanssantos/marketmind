import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { ORDER_LINE_COLORS } from '@shared/constants';
import { PRICE_TAG_WIDTH } from './orderLineTypes';
import type { PriceTagEntry, RenderContext } from './renderContext';
import { drainPriceTagBuffer, type BufferedPriceTag } from './utils/priceTagBuffer';
import { PRICE_TAG_HEIGHT, resolvePriceTagCollisions } from './utils/priceTagCollision';

type StackedPriceTag = PriceTagEntry & BufferedPriceTag;

const tagsInsideChart = (rc: RenderContext): StackedPriceTag[] =>
  [
    ...rc.priceTags.map((tag): StackedPriceTag => ({ ...tag, width: PRICE_TAG_WIDTH })),
    ...drainPriceTagBuffer(rc.manager),
  ].filter(({ y }) => y >= 0 && y <= rc.chartHeight);

export const renderPriceTags = (rc: RenderContext): void => {
  const { ctx, chartWidth, chartHeight } = rc;
  const tags = tagsInsideChart(rc);
  const stackedYs = rc.stackPriceTags
    ? resolvePriceTagCollisions({
        tags: tags.map(({ y }) => ({ y, height: PRICE_TAG_HEIGHT })),
        fixedAnchor: rc.currentPriceTag,
        chartHeight,
      })
    : null;

  tags.forEach(({ priceText, y: levelY, fillColor, flashAlpha, width, textColor }, index) => {
    const y = stackedYs?.[index] ?? levelY;
    const { height } = drawPriceTag({ ctx, priceText, y, x: chartWidth, fillColor, fixedWidth: width, textColor });
    if (!flashAlpha || flashAlpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = flashAlpha;
    ctx.fillStyle = ORDER_LINE_COLORS.FLASH_OVERLAY;
    ctx.fillRect(chartWidth, y - height / 2, width, height);
    ctx.restore();
    rc.needsAnimation = true;
  });
};
