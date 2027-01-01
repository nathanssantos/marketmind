import { useChartLayerFlags, type ChartLayerFlags } from '@renderer/store/chartLayersStore';
import { renderHook } from '@testing-library/react';

export const chartLayerFlagsOf = (panelId: string): ChartLayerFlags => {
  const outsideTheDocument = document.createElement('div');
  const { result, unmount } = renderHook(() => useChartLayerFlags(panelId), { container: outsideTheDocument });
  unmount();
  return result.current;
};
