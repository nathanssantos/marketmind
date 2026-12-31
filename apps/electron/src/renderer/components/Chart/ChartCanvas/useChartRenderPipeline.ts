import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';
import type { BackendExecution } from '../orderLineTypes';
import type { useOrderDragHandler } from '../useOrderDragHandler';
import type { useSlTpPlacementMode } from '@renderer/hooks/useSlTpPlacementMode';
import type { UseChartBaseRenderersResult } from './useChartBaseRenderers';
import type { UseGenericChartIndicatorRenderersResult } from './useGenericChartIndicatorRenderers';
import type { ChartColors } from '@renderer/hooks/useChartColors';
import { clearPriceTagBuffer } from '../utils/priceTagBuffer';
import { useLatestRef } from '../useLatestRef';
import { renderDragPreview, renderSlTpPreview, renderTsPreview, renderOrderPreview, type TagColors } from './chartPreviewRenderers';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';

export interface UseChartRenderPipelineProps {
  manager: CanvasManager | null;
  chartType: string;
  colors: ChartColors;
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
  orderPreviewRef: RefObject<{ price: number; type: 'long' | 'short' } | null>;
}

export const useChartRenderPipeline = ({ manager, colors, ...frame }: UseChartRenderPipelineProps): void => {
  const frameRef = useLatestRef(frame);
  const tagColorsRef = useRef<TagColors>({ background: colors.background, text: colors.text });

  useEffect(() => {
    if (!manager) return;
    const tagColors = tagColorsRef.current;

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
      timed('currentPriceLine', b.renderCurrentPriceLine_Line);
    };

    const renderOverlayOnly = (): boolean => {
      const r = frameRef.current;
      const b = r.baseRenderers;

      timed('drawings', r.renderDrawings);
      timed('candlePatterns', r.renderCandlePatterns);
      timed('strategies', r.renderStrategies);
      timed('eventScale', r.renderEventScale);
      const orderLinesAnimate = timed('orderLines', r.renderOrderLines);
      timed('gridPreview', r.renderGridPreview);

      timed('previews', () => {
        renderDragPreview(manager, r.orderDragHandler, tagColors);
        renderSlTpPreview(manager, r.slTpPlacement, r.allExecutions, tagColors);
        renderTsPreview(manager, r.tsPlacementActive, r.tsPlacementPreviewPrice, tagColors);
      });

      timed('currentPriceLabel', b.renderCurrentPriceLine_Label);
      timed('crosshair', b.renderCrosshairPriceLine);

      timed('orderPreview', () => renderOrderPreview(manager, r.orderPreviewRef, tagColors));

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
  }, [manager]);
};
