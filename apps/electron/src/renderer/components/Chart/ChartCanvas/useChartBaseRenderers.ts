import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { MarketType } from '@marketmind/types';
import type { MutableRefObject } from 'react';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useGridRenderer } from '../useGridRenderer';
import { useKlineRenderer } from '../useKlineRenderer';
import { useLineChartRenderer } from '../useLineChartRenderer';
import { useCurrentPriceLineRenderer } from '../useCurrentPriceLineRenderer';
import { useCrosshairPriceLineRenderer } from '../useCrosshairPriceLineRenderer';
import { useWatermarkRenderer } from '../useWatermarkRenderer';

export interface UseChartBaseRenderersProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  chartType: string;
  advancedConfig?: ChartAppearanceConfig;
  showGrid: boolean;
  showCurrentPriceLine: boolean;
  showCrosshair: boolean;
  hoveredKlineIndexRef: MutableRefObject<number | undefined>;
  mousePositionRef: React.MutableRefObject<{ x: number; y: number } | null>;
  timeframe: string;
  symbol?: string;
  marketType?: MarketType;
}

export interface UseChartBaseRenderersResult {
  renderGrid: () => void;
  renderKlines: () => void;
  renderLineChart: () => void;
  renderCurrentPriceLine_Line: () => void;
  renderCurrentPriceLine_Label: () => void;
  renderCrosshairPriceLine: () => void;
  renderWatermark: () => void;
}

export const useChartBaseRenderers = ({
  manager,
  colors,
  chartType,
  advancedConfig,
  showGrid,
  showCurrentPriceLine,
  showCrosshair,
  hoveredKlineIndexRef,
  mousePositionRef,
  timeframe,
  symbol,
  marketType,
}: UseChartBaseRenderersProps): UseChartBaseRenderersResult => {
  const { render: renderGrid } = useGridRenderer({
    manager,
    colors,
    enabled: showGrid,
    ...(advancedConfig?.gridLineWidth !== undefined && {
      gridLineWidth: advancedConfig.gridLineWidth,
    }),
  });

  const { render: renderKlines } = useKlineRenderer({
    manager,
    colors,
    enabled: chartType !== 'line',
    ...(advancedConfig?.rightMargin !== undefined && {
      rightMargin: advancedConfig.rightMargin,
    }),
    ...(advancedConfig?.klineWickWidth !== undefined && {
      klineWickWidth: advancedConfig.klineWickWidth,
    }),
    hoveredKlineIndexRef,
  });

  const { render: renderLineChart } = useLineChartRenderer({
    manager,
    colors,
    enabled: chartType === 'line',
    ...(advancedConfig?.rightMargin !== undefined && {
      rightMargin: advancedConfig.rightMargin,
    }),
  });

  const { renderLine: renderCurrentPriceLine_Line, renderLabel: renderCurrentPriceLine_Label } =
    useCurrentPriceLineRenderer({
      manager,
      colors,
      enabled: showCurrentPriceLine,
      ...(advancedConfig?.currentPriceLineWidth !== undefined && {
        lineWidth: advancedConfig.currentPriceLineWidth,
      }),
      ...(advancedConfig?.currentPriceLineStyle !== undefined && {
        lineStyle: advancedConfig.currentPriceLineStyle,
      }),
      timeframe,
    });

  const { render: renderCrosshairPriceLine } = useCrosshairPriceLineRenderer({
    manager,
    colors,
    enabled: showCrosshair,
    mousePositionRef,
    lineWidth: 1,
    lineStyle: 'solid',
    ...(advancedConfig?.rightMargin !== undefined && {
      rightMargin: advancedConfig.rightMargin,
    }),
  });

  const { render: renderWatermark } = useWatermarkRenderer({
    manager,
    colors,
    symbol,
    timeframe,
    marketType,
    enabled: true,
  });

  return {
    renderGrid,
    renderKlines,
    renderLineChart,
    renderCurrentPriceLine_Line,
    renderCurrentPriceLine_Label,
    renderCrosshairPriceLine,
    renderWatermark,
  };
};
