import { Box, useToken } from '@chakra-ui/react';
import { getCurrencySymbol } from '@renderer/utils/currencyFormatter';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { EquityChartPoint, SeriesStyle } from './equityCurve';
import { EquityTooltip } from './EquityTooltip';

interface EquityPlotProps {
  points: EquityChartPoint[];
  shownSeries: SeriesStyle[];
  currency: string;
}

export const EquityPlot = ({ points, shownSeries, currency }: EquityPlotProps): ReactElement => {
  const { t } = useTranslation();
  const [equityColor, gridColor, axisColor, breakevenColor] = useToken('colors', [
    'chart.line.default',
    'chart.grid',
    'chart.axis.label',
    'fg.muted',
  ]);
  const axisStyle = { fontSize: '10px', fill: axisColor };

  return (
    <Box h="320px" minW={0}>
      <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
        <ComposedChart data={points}>
          <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
          <XAxis dataKey="time" style={axisStyle} />
          <YAxis
            yAxisId="left"
            tickFormatter={(value: number) => `${getCurrencySymbol(currency)}${value.toLocaleString()}`}
            style={axisStyle}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            tickFormatter={(value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(0)}`}
            style={axisStyle}
          />
          <Tooltip
            content={
              <EquityTooltip
                currency={currency}
                equityColor={equityColor}
                breakevenColor={breakevenColor}
                shownSeries={shownSeries}
              />
            }
          />
          <ReferenceLine yAxisId="right" y={0} stroke={gridColor} strokeDasharray="2 2" />
          <defs>
            <linearGradient id="colorEquityAnalytics" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={equityColor} stopOpacity={0.3} />
              <stop offset="95%" stopColor={equityColor} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            yAxisId="left"
            type="monotone"
            dataKey="equity"
            stroke={equityColor}
            fillOpacity={1}
            fill="url(#colorEquityAnalytics)"
            name={t('trading.wallets.equity')}
            isAnimationActive={false}
          />
          <Line
            yAxisId="left"
            type="stepAfter"
            dataKey="breakeven"
            stroke={breakevenColor}
            strokeDasharray="5 5"
            dot={false}
            name={t('analytics.breakeven')}
            isAnimationActive={false}
          />
          {shownSeries.map(({ series, label, color }) => (
            <Line
              key={series}
              yAxisId="right"
              type="monotone"
              dataKey={series}
              stroke={color}
              strokeWidth={1.5}
              dot={false}
              name={label}
              isAnimationActive={false}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </Box>
  );
};
