import type { useChartLayerFlags } from '@renderer/store/chartLayersStore';
import { useCallback } from 'react';
import type { UseGenericChartIndicatorRenderersResult } from './useGenericChartIndicatorRenderers';

interface ChartLayers {
  flags: ReturnType<typeof useChartLayerFlags>;
  renderOrderLines: () => boolean;
  forgetClickableAreas: () => void;
  renderDrawings: () => void;
  genericRenderers: UseGenericChartIndicatorRenderersResult;
}

type VisibleLayers = Pick<ChartLayers, 'renderOrderLines' | 'renderDrawings' | 'genericRenderers'>;

const drawNothing = (): void => undefined;

const HIDDEN_INDICATORS: UseGenericChartIndicatorRenderersResult = {
  renderAllOverlayIndicators: drawNothing,
  renderAllPanelIndicators: drawNothing,
  renderAllCustomIndicators: drawNothing,
};

export const useVisibleLayers = ({
  flags,
  renderOrderLines,
  forgetClickableAreas,
  renderDrawings,
  genericRenderers,
}: ChartLayers): VisibleLayers => {
  const renderVisibleOrderLines = useCallback((): boolean => {
    if (flags.orderLines) return renderOrderLines();
    forgetClickableAreas();
    return false;
  }, [renderOrderLines, forgetClickableAreas, flags.orderLines]);

  return {
    renderOrderLines: renderVisibleOrderLines,
    renderDrawings: flags.drawings ? renderDrawings : drawNothing,
    genericRenderers: flags.indicators ? genericRenderers : HIDDEN_INDICATORS,
  };
};
