import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { dashPattern } from './dashPattern';

export type LineStyle = ChartAppearanceConfig['currentPriceLineStyle'];

export const LINE_STYLE_DASHES: Record<LineStyle, number[]> = {
  solid: [],
  dashed: dashPattern({ dash: 8, gap: 4 }),
  dotted: dashPattern({ dash: 2, gap: 3 }),
};
