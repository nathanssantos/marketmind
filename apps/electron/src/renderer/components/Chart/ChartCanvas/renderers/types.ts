import type { IndicatorDefinition, IndicatorParamValue, RenderKind } from '@marketmind/trading-core';
import type { LiquidityHeatmapSnapshot, MarketEvent } from '@marketmind/types';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { IndicatorInstance } from '@renderer/store/indicatorStore';
import type { LiquidityColorMode } from '@renderer/components/Chart/liquidityLUTs';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import type { ValueSeries } from '../../seriesValues';

export interface GenericRendererExternal {
  marketEvents?: MarketEvent[];
  liquidityHeatmapRef?: RefObject<LiquidityHeatmapSnapshot | null>;
  liquidityColorMode?: LiquidityColorMode;
  timeframe?: string;
  hoveredKlineIndexRef?: RefObject<number | undefined>;
  volumeHeightRatio?: number;
}

export interface GenericRendererCtx {
  manager: CanvasManager;
  colors: ChartThemeColors;
  external?: GenericRendererExternal;
}

export interface GenericRendererInput {
  instance: IndicatorInstance;
  definition: IndicatorDefinition;
  values: Record<string, ValueSeries>;
}

export type GenericRenderer = (ctx: GenericRendererCtx, input: GenericRendererInput) => void;

export type RendererRegistry = Partial<Record<RenderKind, GenericRenderer>>;

type ParamSource = Pick<GenericRendererInput, 'instance' | 'definition'>;

const paramValue = ({ instance, definition }: ParamSource, key: string): IndicatorParamValue | undefined =>
  instance.params[key] ?? definition.params.find((param) => param.key === key)?.default;

export const numberParam = (source: ParamSource, key: string): number | undefined => {
  const value = paramValue(source, key);
  return typeof value === 'number' ? value : undefined;
};

export const textParam = (source: ParamSource, key: string): string | undefined => {
  const value = paramValue(source, key);
  return typeof value === 'string' ? value : undefined;
};

export const primarySeriesOf = ({ definition, values }: GenericRendererInput): ValueSeries | undefined => {
  const key = definition.outputs[0]?.key;
  return key === undefined ? undefined : values[key];
};

export const paneIdOf = ({ render, type }: IndicatorDefinition): string => render.paneId ?? type;
