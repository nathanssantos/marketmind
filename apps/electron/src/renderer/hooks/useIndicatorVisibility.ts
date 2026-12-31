import { useIndicatorStore } from '@renderer/store/indicatorStore';
import { useShallow } from 'zustand/react/shallow';

export interface IndicatorVisibility {
  showVolume: boolean;
  showOrb: boolean;
  heatmapEnabled: boolean;
}

export const useIndicatorVisibility = (): IndicatorVisibility =>
  useIndicatorStore(
    useShallow(({ instances }) => {
      const visibleTypes = new Set(instances.filter(({ visible }) => visible).map(({ catalogType }) => catalogType));
      return {
        showVolume: visibleTypes.has('volume'),
        showOrb: visibleTypes.has('orb'),
        heatmapEnabled: visibleTypes.has('liquidityHeatmap') || visibleTypes.has('liquidationMarkers'),
      };
    }),
  );
