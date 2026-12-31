import type { Dimensions } from '@renderer/utils/canvas/coordinateSystem';
import { CHART_CONFIG } from '@shared/constants';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';

export const priceScaleLeftOf = ({ width }: Dimensions, config?: ChartAppearanceConfig): number =>
  width - (config?.paddingRight ?? CHART_CONFIG.CANVAS_PADDING_RIGHT);

export const timeScaleTopOf = ({ height }: Dimensions): number => height - CHART_CONFIG.CANVAS_PADDING_BOTTOM;
