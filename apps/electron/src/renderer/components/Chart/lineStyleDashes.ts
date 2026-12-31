import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';

export type LineStyle = ChartAppearanceConfig['currentPriceLineStyle'];

export const LINE_STYLE_DASHES: Record<LineStyle, number[]> = {
  solid: [],
  dashed: [8, 4],
  dotted: [2, 3],
};
