import type { CoordinateMapper, Drawing } from '@marketmind/chart-studies';
import type { ChartThemeColors } from '@renderer/hooks/useChartColors';
import type { PositionRiskContext, TicketButtonRef } from './renderPosition';

export interface DrawingFrame {
  ctx: CanvasRenderingContext2D;
  mapper: CoordinateMapper;
  chartWidth: number;
  chartHeight: number;
  colors: ChartThemeColors;
  barsLabel: string;
  getRiskContext: (entryPrice: number, stopLossPrice: number) => PositionRiskContext | null;
}

export interface DrawingToRender<D extends Drawing = Drawing> extends DrawingFrame {
  drawing: D;
  isSelected: boolean;
  ticketButton?: TicketButtonRef;
}
