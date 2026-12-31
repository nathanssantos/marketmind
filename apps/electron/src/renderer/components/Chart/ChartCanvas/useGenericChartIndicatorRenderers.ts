import type { IndicatorDefinition } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { IndicatorInstance } from '@renderer/store/indicatorStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { IndicatorOutputs } from '@shared/types/indicatorOutputs';
import type { RefObject } from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLatestRef } from '@renderer/hooks/useLatestRef';
import { drawPanelBackground } from '../utils/oscillatorRendering';
import { followInstancesOfPanel } from './instancesOfPanel';
import { getCustomRenderer, getRenderer, type GenericRenderer, type GenericRendererExternal } from './renderers';
import { paneIdOf } from './renderers/types';

export interface UseGenericChartIndicatorRenderersProps {
  manager: CanvasManager | null;
  colors: ChartThemeColors;
  outputsRef: RefObject<Map<string, IndicatorOutputs>>;
  external?: GenericRendererExternal;
  panelId?: string;
}

export interface UseGenericChartIndicatorRenderersResult {
  renderAllOverlayIndicators: () => void;
  renderAllPanelIndicators: () => void;
  renderAllCustomIndicators: () => void;
}

interface DrawableIndicator {
  instance: IndicatorInstance;
  definition: IndicatorDefinition;
  renderer: GenericRenderer;
}

interface DrawableIndicators {
  overlays: DrawableIndicator[];
  panes: Map<string, DrawableIndicator[]>;
  customs: DrawableIndicator[];
}

const rendererOf = ({ render }: IndicatorDefinition): GenericRenderer | undefined => {
  if (render.kind !== 'custom') return getRenderer(render.kind);
  return render.rendererId ? getCustomRenderer(render.rendererId) : undefined;
};

const groupDrawables = (instances: IndicatorInstance[]): DrawableIndicators => {
  const drawables: DrawableIndicators = { overlays: [], panes: new Map(), customs: [] };
  const byZIndex = [...instances].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
  for (const instance of byZIndex) {
    const definition = instance.visible ? INDICATOR_CATALOG[instance.catalogType] : undefined;
    const renderer = definition && rendererOf(definition);
    if (!renderer) continue;
    const drawable = { instance, definition, renderer };
    const { kind } = definition.render;
    if (kind === 'custom') {
      drawables.customs.push(drawable);
    } else if (kind.startsWith('overlay-')) {
      drawables.overlays.push(drawable);
    } else {
      const paneId = paneIdOf(definition);
      const pane = drawables.panes.get(paneId);
      if (pane) pane.push(drawable);
      else drawables.panes.set(paneId, [drawable]);
    }
  }
  return drawables;
};

export const useGenericChartIndicatorRenderers = ({
  manager,
  colors,
  outputsRef,
  external,
  panelId,
}: UseGenericChartIndicatorRenderersProps): UseGenericChartIndicatorRenderersResult => {
  const externalRef = useLatestRef(external);
  const colorsRef = useLatestRef(colors);
  const drawablesRef = useRef<DrawableIndicators | null>(null);

  useEffect(
    () => followInstancesOfPanel(panelId, (instances) => {
      drawablesRef.current = groupDrawables(instances);
      manager?.markDirty('all');
    }),
    [manager, panelId],
  );

  useEffect(() => {
    manager?.markDirty('klines');
  }, [manager, external?.marketEvents]);

  const drawAll = useCallback((target: CanvasManager, drawables: DrawableIndicator[]): void => {
    const context = { manager: target, colors: colorsRef.current, external: externalRef.current };
    for (const { instance, definition, renderer } of drawables) {
      const values = outputsRef.current.get(instance.id);
      if (values) renderer(context, { instance, definition, values });
    }
  }, [outputsRef, colorsRef, externalRef]);

  const renderAllOverlayIndicators = useCallback(() => {
    const ctx = manager?.getContext();
    const dimensions = manager?.getDimensions();
    const overlays = drawablesRef.current?.overlays;
    if (!manager || !ctx || !dimensions || !overlays?.length) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, dimensions.width, dimensions.chartHeight);
    ctx.clip();
    drawAll(manager, overlays);
    ctx.restore();
  }, [manager, drawAll]);

  const renderAllPanelIndicators = useCallback(() => {
    const ctx = manager?.getContext();
    const dimensions = manager?.getDimensions();
    if (!manager || !ctx || !dimensions) return;

    const hasValues = ({ instance }: DrawableIndicator): boolean => outputsRef.current.has(instance.id);
    drawablesRef.current?.panes.forEach((drawables, paneId) => {
      if (!drawables.some(hasValues)) return;
      const pane = manager.getPanelInfo(paneId);
      ctx.save();
      if (pane) drawPanelBackground({ ctx, panelY: pane.y, panelHeight: pane.height, chartWidth: dimensions.chartWidth });
      drawAll(manager, drawables);
      ctx.restore();
    });
  }, [manager, outputsRef, drawAll]);

  const renderAllCustomIndicators = useCallback(() => {
    if (manager && drawablesRef.current) drawAll(manager, drawablesRef.current.customs);
  }, [manager, drawAll]);

  return useMemo(
    () => ({ renderAllOverlayIndicators, renderAllPanelIndicators, renderAllCustomIndicators }),
    [renderAllOverlayIndicators, renderAllPanelIndicators, renderAllCustomIndicators],
  );
};
