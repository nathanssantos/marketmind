import type { KlineSource } from '@renderer/hooks/klineFeed/LiveKlineSeries';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { exposeCanvasManagerForE2E, exposeIsPanningForE2E } from '@renderer/utils/e2eBridge';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useEffect } from 'react';

interface UseChartCanvasSyncProps {
  manager: CanvasManager | null;
  klineSource?: KlineSource;
  isPanning: boolean;
  colors: ChartThemeColors;
  isFlipped: boolean;
  advancedConfig?: ChartAppearanceConfig;
}

export const useChartCanvasSync = ({ manager, klineSource, isPanning, colors, isFlipped, advancedConfig }: UseChartCanvasSyncProps): void => {
  useEffect(() => {
    if (!manager || !klineSource) return;
    return klineSource.subscribe(() => {
      manager.setKlines(klineSource.getKlines());
      manager.markDirty('klines');
    });
  }, [manager, klineSource]);

  useEffect(() => {
    exposeCanvasManagerForE2E(manager);
    return () => exposeCanvasManagerForE2E(null);
  }, [manager]);

  useEffect(() => {
    exposeIsPanningForE2E(isPanning);
  }, [isPanning]);

  const paddingTop = advancedConfig?.paddingTop;
  const paddingBottom = advancedConfig?.paddingBottom;
  useEffect(() => {
    if (!manager || paddingTop === undefined || paddingBottom === undefined) return;
    manager.setChartPadding(paddingTop, paddingBottom);
    manager.markDirty('all');
  }, [manager, paddingTop, paddingBottom]);

  useEffect(() => {
    if (!manager) return;
    manager.invalidateBaseLayer();
    manager.markDirty('all');
  }, [manager, colors]);

  useEffect(() => {
    manager?.setFlipped(isFlipped);
  }, [manager, isFlipped]);
};
