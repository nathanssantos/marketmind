import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useEffect } from 'react';
import type { BackendExecution } from '../orderLineTypes';
import type { useOrderDragHandler } from '../useOrderDragHandler';
import type { useSlTpPlacementMode } from '@renderer/hooks/useSlTpPlacementMode';
import type { UseChartBaseRenderersResult } from './useChartBaseRenderers';
import type { UseGenericChartIndicatorRenderersResult } from './useGenericChartIndicatorRenderers';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import { clearPriceTagBuffer } from '../utils/priceTagBuffer';
import { useLatestRef } from '@renderer/hooks/useLatestRef';
import { renderDragPreview, renderSlTpPreview, renderTsPreview, renderOrderPreview } from './chartPreviewRenderers';
import type { OrderPreview } from './chartInteractionTypes';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';

export interface UseChartRenderPipelineProps {
  manager: CanvasManager | null;
  chartType: string;
  colors: ChartThemeColors;
  allExecutions: BackendExecution[];
  baseRenderers: UseChartBaseRenderersResult;
  genericRenderers: UseGenericChartIndicatorRenderersResult;
  renderOrderLines: () => boolean;
  renderGridPreview: () => void;
  renderDrawings: () => void;
  renderEventScale: () => void;
  renderCandlePatterns: () => void;
  renderStrategies: () => void;
  orderDragHandler: ReturnType<typeof useOrderDragHandler>;
  slTpPlacement: ReturnType<typeof useSlTpPlacementMode>;
  tsPlacementActive: boolean;
  tsPlacementPreviewPrice: number | null;
  orderPreviewRef: RefObject<OrderPreview | null>;
  describeEntry: (preview: OrderPreview) => string | null;
  symbol: string | undefined;
}

export const useChartRenderPipeline = ({ manager, ...frame }: UseChartRenderPipelineProps): void => {
  const frameRef = useLatestRef(frame);

  useEffect(() => {
    if (!manager) return;

    const timed = <T,>(section: string, fn: () => T): T => {
      const ts = perfMonitor.mark();
      const result = fn();
      perfMonitor.measure(section, ts);
      return result;
    };

    const renderBase = (): void => {
      const r = frameRef.current;
      const b = r.baseRenderers;
      const g = r.genericRenderers;

      timed('clear', () => manager.clear());
      clearPriceTagBuffer(manager);
      timed('watermark', b.renderWatermark);
      timed('grid', b.renderGrid);
      timed('customIndicators', g.renderAllCustomIndicators);
      if (r.chartType === 'line') {
        timed('lineChart', b.renderLineChart);
      } else {
        timed('klines', b.renderKlines);
      }
      timed('overlayIndicators', g.renderAllOverlayIndicators);
      timed('panelIndicators', g.renderAllPanelIndicators);
      timed('currentPriceLine', b.renderCurrentPriceLine);
    };

    const renderOverlayOnly = (): boolean => {
      const r = frameRef.current;
      const b = r.baseRenderers;
      const tagColors = r.colors;

      timed('drawings', r.renderDrawings);
      timed('candlePatterns', r.renderCandlePatterns);
      timed('strategies', r.renderStrategies);
      timed('eventScale', r.renderEventScale);
      const orderLinesAnimate = timed('orderLines', r.renderOrderLines);
      timed('gridPreview', r.renderGridPreview);

      timed('previews', () => {
        renderDragPreview(manager, r.orderDragHandler, tagColors);
        renderSlTpPreview(manager, r.slTpPlacement, r.allExecutions, tagColors);
        renderTsPreview({ manager, isPlacementActive: r.tsPlacementActive, price: r.tsPlacementPreviewPrice, tagColors });
      });

      timed('currentPriceLabel', b.renderCurrentPriceLabel);
      timed('crosshair', b.renderCrosshairPriceLine);

      timed('orderPreview', () => {
        const preview = r.orderPreviewRef.current;
        if (!preview || !r.symbol) return;
        renderOrderPreview({ manager, preview, tagColors, effectLabel: r.describeEntry(preview) });
      });

      return orderLinesAnimate;
    };

    const renderWithDirtyFlagCleanup = (): void => {
      const frameTs = perfMonitor.beginFrame();
      const flags = manager.getDirtyFlags();
      const isOverlayOnly = flags.overlays && !flags.all && !flags.klines && !flags.viewport && !flags.dimensions;

      const baseIsReused = isOverlayOnly && manager.hasBaseSnapshot() && manager.restoreBaseLayer();
      if (!baseIsReused) {
        renderBase();
        if (manager.shouldSnapshotBaseLayer()) manager.snapshotBaseLayer();
      }
      const orderLinesAnimate = renderOverlayOnly();

      manager.clearDirtyFlags();
      if (orderLinesAnimate) manager.markDirty('overlays');
      perfMonitor.endFrame(frameTs);
    };

    manager.setRenderCallback(renderWithDirtyFlagCleanup);

    return () => {
      manager.setRenderCallback(null);
    };
  }, [manager, frameRef]);
};
