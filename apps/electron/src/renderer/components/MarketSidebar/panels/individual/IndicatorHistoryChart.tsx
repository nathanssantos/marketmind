import type { ReactElement } from 'react';
import { Area, AreaChart, ReferenceLine, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { CHART_MARGIN, TOOLTIP_STYLE, formatTooltipDate } from '../../tabs/marketIndicatorUtils';

const paletteColor = (palette: string): string => `var(--chakra-colors-${palette}-500)`;

interface ReferenceLevel {
  y: number;
  palette?: string;
  opacity?: number;
}

interface HistoryPoint {
  timestamp: number;
  value?: number;
  dominance?: number;
  longAccount?: number;
}

interface IndicatorHistoryChartProps {
  id: string;
  points: HistoryPoint[] | undefined;
  dataKey: Exclude<keyof HistoryPoint, 'timestamp'>;
  palette: string;
  seriesName: string;
  formatValue: (value: number) => string;
  yDomain?: [number, number | 'auto'];
  referenceLevels?: ReferenceLevel[];
}

export const IndicatorHistoryChart = ({
  id,
  points = [],
  dataKey,
  palette,
  seriesName,
  formatValue,
  yDomain,
  referenceLevels = [],
}: IndicatorHistoryChartProps): ReactElement => {
  const gradientId = `${id}GradientPanel`;
  const color = paletteColor(palette);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={points} margin={CHART_MARGIN}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={color} stopOpacity={0.3} />
            <stop offset="95%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {yDomain && <YAxis domain={yDomain} hide />}
        {referenceLevels.map(({ y, palette: levelPalette = 'gray', opacity = 0.5 }) => (
          <ReferenceLine
            key={y}
            y={y}
            stroke={paletteColor(levelPalette)}
            strokeDasharray="3 3"
            strokeOpacity={opacity}
          />
        ))}
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          labelFormatter={formatTooltipDate}
          formatter={(value) => [formatValue(value as number), seriesName]}
        />
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#${gradientId})`} />
      </AreaChart>
    </ResponsiveContainer>
  );
};
