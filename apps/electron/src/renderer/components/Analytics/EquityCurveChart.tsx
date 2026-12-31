import { Box, HStack, Stack, Text, useToken } from '@chakra-ui/react';
import { Callout, LoadingSpinner, PanelHeader } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAnalytics } from '@renderer/hooks/useBackendAnalytics';
import {
  formatSignedPercent,
  formatWalletCurrency,
  formatWalletCurrencyWithSign,
  getCurrencySymbol,
} from '@renderer/utils/currencyFormatter';
import { memo, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { finiteOrZero, toChartPoint, type EquitySeries, type SeriesStyle } from './equityCurve';
import { EquityTooltip } from './EquityTooltip';

const HIDDEN_SERIES_OPACITY = 0.4;
const HIDDEN_SERIES_HOVER_OPACITY = 0.7;

interface SeriesLegendChipProps {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}

const SeriesLegendChip = ({ label, color, active, onClick }: SeriesLegendChipProps): ReactElement => (
  <Box
    as="button"
    onClick={onClick}
    px={2}
    py={0.5}
    borderRadius="sm"
    fontSize="2xs"
    fontWeight="medium"
    cursor="pointer"
    opacity={active ? 1 : HIDDEN_SERIES_OPACITY}
    bg={active ? 'bg.muted' : 'transparent'}
    border="1px solid"
    borderColor={active ? 'border.muted' : 'transparent'}
    transition="opacity 0.15s, background 0.15s"
    _hover={{ opacity: active ? 1 : HIDDEN_SERIES_HOVER_OPACITY }}
  >
    <Box as="span" display="inline-block" w="8px" h="8px" borderRadius="full" bg={color} mr={1.5} />
    {label}
  </Box>
);

interface SummaryItemProps {
  label: string;
  color?: string;
  children: ReactNode;
}

const SummaryItem = ({ label, color, children }: SummaryItemProps): ReactElement => (
  <Box>
    <Text color="fg.muted" fontSize="2xs">{label}</Text>
    <Text fontWeight="semibold" color={color}>{children}</Text>
  </Box>
);

const ALL_SHOWN: Record<EquitySeries, boolean> = { cumulativePnl: true, cumulativeFees: true, cumulativeFunding: true };

interface EquityCurveChartProps {
  walletId: string;
  currency: string;
}

export const EquityCurveChart = memo(({ walletId, currency }: EquityCurveChartProps) => {
  const { t, i18n } = useTranslation();
  const { wallets } = useActiveWallet();
  const initialBalance = wallets.find(({ id }) => id === walletId)?.initialBalance;
  const { equityCurve, isLoadingEquityCurve } = useBackendAnalytics(walletId, 'all');
  const [isShown, setIsShown] = useState(ALL_SHOWN);

  const [equityColor, gridColor, axisColor, profitColor, lossColor, warningColor, breakevenColor] = useToken('colors', [
    'chart.line.default',
    'chart.grid',
    'chart.axis.label',
    'trading.profit',
    'trading.loss',
    'trading.warning',
    'fg.muted',
  ]);

  const chartData = useMemo(() => {
    const initialCapital = parseFloat(initialBalance ?? '0');
    return equityCurve.map((point) => toChartPoint(point, initialCapital, i18n.language));
  }, [equityCurve, initialBalance, i18n.language]);

  const allSeries: SeriesStyle[] = [
    { series: 'cumulativePnl', label: t('analytics.cumulativePnl'), color: profitColor },
    { series: 'cumulativeFees', label: t('analytics.cumulativeFees'), color: lossColor },
    { series: 'cumulativeFunding', label: t('analytics.cumulativeFunding'), color: warningColor },
  ];
  const shownSeries = allSeries.filter(({ series }) => isShown[series]);

  const toggleSeries = (series: EquitySeries): void =>
    setIsShown((shown) => ({ ...shown, [series]: !shown[series] }));

  if (isLoadingEquityCurve) return <LoadingSpinner />;

  const lastPoint = chartData.at(-1);
  if (!lastPoint || chartData.length === 1) {
    return (
      <Callout tone="neutral" compact>
        {t('trading.wallets.noTradesYet')}
      </Callout>
    );
  }

  const axisStyle = { fontSize: '10px', fill: axisColor };

  return (
    <Stack gap={3}>
      <PanelHeader
        title={t('trading.wallets.equityCurve')}
        action={
          <HStack gap={1.5}>
            {allSeries.map(({ series, label, color = '' }) => (
              <SeriesLegendChip
                key={series}
                label={label}
                color={color}
                active={isShown[series]}
                onClick={() => toggleSeries(series)}
              />
            ))}
          </HStack>
        }
      />

      <HStack gap={6} fontSize="xs" px={1}>
        <SummaryItem label={t('analytics.realProfit')} color={lastPoint.realProfit >= 0 ? 'trading.profit' : 'trading.loss'}>
          {formatWalletCurrencyWithSign(finiteOrZero(lastPoint.realProfit), currency)} ({formatSignedPercent(lastPoint.realProfitPercent)})
        </SummaryItem>
        <SummaryItem label={t('analytics.breakeven')}>{formatWalletCurrency(finiteOrZero(lastPoint.breakeven), currency)}</SummaryItem>
        <SummaryItem label={t('trading.wallets.equity')}>{formatWalletCurrency(finiteOrZero(lastPoint.equity), currency)}</SummaryItem>
      </HStack>

      <Box h="320px" minW={0}>
        <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
          <ComposedChart data={chartData}>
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
    </Stack>
  );
});

EquityCurveChart.displayName = 'EquityCurveChart';
