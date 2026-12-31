import {
  Button,
  ButtonGroup,
  Grid,
  GridItem,
  Stack,
  Text,
} from '@chakra-ui/react';
import { DEFAULT_CURRENCY } from '@marketmind/types';
import type { ComponentProps, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { DataCard, LoadingSpinner, PanelHeader } from '../ui';
import { useBackendAnalytics } from '../../hooks/useBackendAnalytics';
import { convertUsdtToBrl, useCurrencyStore } from '../../store/currencyStore';
import { type AnalyticsPeriod, useUIStore } from '../../store/uiStore';
import { MM } from '@marketmind/tokens';
import { formatBRL, formatRatio, formatSignedPercent, formatWalletCurrencyWithSign } from '../../utils/currencyFormatter';
import { pnlColor } from '../../utils/pnlColor';
import { formatTradeDuration, type DurationUnits } from '../../utils/tradeDuration';

interface PerformancePanelProps {
  walletId: string;
  currency?: string;
}

const PERIODS: { value: AnalyticsPeriod; labelKey: string }[] = [
  { value: 'day', labelKey: 'trading.analytics.periods.day' },
  { value: 'week', labelKey: 'trading.analytics.periods.week' },
  { value: 'month', labelKey: 'trading.analytics.periods.month' },
  { value: 'all', labelKey: 'trading.analytics.periods.all' },
];

interface DailyStats {
  avgTradeDurationHours: number;
  dayWinRate: number;
  winningDays: number;
  losingDays: number;
  breakevenDays: number;
  avgProfitPerDay: number;
  avgLossPerDay: number;
}

const dailyStatsOf = (stats: { [Stat in keyof DailyStats]?: number | null }): DailyStats => ({
  avgTradeDurationHours: stats.avgTradeDurationHours ?? 0,
  dayWinRate: stats.dayWinRate ?? 0,
  winningDays: stats.winningDays ?? 0,
  losingDays: stats.losingDays ?? 0,
  breakevenDays: stats.breakevenDays ?? 0,
  avgProfitPerDay: stats.avgProfitPerDay ?? 0,
  avgLossPerDay: stats.avgLossPerDay ?? 0,
});

const Metric = (props: ComponentProps<typeof DataCard>): ReactElement => (
  <GridItem>
    <DataCard {...props} />
  </GridItem>
);

export const PerformancePanel = ({ walletId, currency = DEFAULT_CURRENCY }: PerformancePanelProps): ReactElement => {
  const { t } = useTranslation();
  const period = useUIStore((s) => s.performancePeriod);
  const setPeriod = useUIStore((s) => s.setPerformancePeriod);
  const { performance, isLoadingPerformance } = useBackendAnalytics(walletId, period);
  const usdtBrlRate = useCurrencyStore((s) => s.usdtBrlRate);
  const showBrlValues = useCurrencyStore((s) => s.showBrlValues);

  if (isLoadingPerformance) {
    return <LoadingSpinner />;
  }

  if (!performance) {
    return (
      <Text textAlign="center" color="fg.muted" py={8}>
        {t('trading.analytics.performance.noData')}
      </Text>
    );
  }

  const daily = dailyStatsOf(performance);
  const formatCurrency = (value: number) => formatWalletCurrencyWithSign(value, currency);

  const formatCurrencyWithBrl = (value: number) => {
    const formatted = formatCurrency(value);
    if (!showBrlValues) return formatted;
    const brl = formatBRL(convertUsdtToBrl(Math.abs(value), usdtBrlRate));
    return `${formatted} (${brl})`;
  };

  const describeNetResult = ({ grossPnL, totalFees, totalFunding }: { grossPnL: number; totalFees: number; totalFunding: number }) =>
    [
      { labelKey: 'trading.analytics.performance.grossPnL', amount: grossPnL },
      { labelKey: 'trading.analytics.performance.fees', amount: totalFees },
      ...(totalFunding !== 0 ? [{ labelKey: 'trading.analytics.performance.funding', amount: totalFunding }] : []),
    ].map(({ labelKey, amount }) => `${t(labelKey)}: ${formatCurrency(amount)}`).join(' · ');

  const profitFactorColor = (ratio: number | null) => {
    if (ratio === null) return 'trading.profit';
    return ratio === 0 && performance.losingTrades === 0 ? 'fg.muted' : pnlColor(ratio - 1);
  };

  const durationUnits: DurationUnits = {
    minutes: (minutes) => t('analytics.durationMinutes', { minutes }),
    hours: (hours) => t('analytics.durationHours', { hours }),
  };

  return (
    <Stack gap={3}>
      <PanelHeader
        title={t('trading.analytics.performance.title')}
        action={
          <ButtonGroup size={MM.buttonSize.nav} variant="outline" flexWrap="wrap">
            {PERIODS.map((p) => (
              <Button
                key={p.value}
                onClick={() => setPeriod(p.value)}
                variant={period === p.value ? 'solid' : 'outline'}
                px={2}
              >
                {t(p.labelKey)}
              </Button>
            ))}
          </ButtonGroup>
        }
      />

      <Grid templateColumns="repeat(3, 1fr)" gap={2}>
        <Metric
          label={t('trading.analytics.performance.totalReturn')}
          value={formatSignedPercent(performance.totalReturn)}
          valueColor={pnlColor(performance.totalReturn)}
        />
        <Metric
          label={t('trading.analytics.performance.netPnL')}
          value={formatCurrencyWithBrl(performance.netPnL)}
          valueColor={pnlColor(performance.netPnL)}
          subtext={describeNetResult(performance)}
        />
        <Metric
          label={t('trading.analytics.performance.winRate')}
          value={`${performance.winRate.toFixed(1)}%`}
          subtext={`${performance.winningTrades}W / ${performance.losingTrades}L`}
        />
      </Grid>

      <Grid templateColumns="repeat(3, 1fr)" gap={2}>
        <Metric
          label={t('trading.analytics.performance.profitFactor')}
          value={formatRatio(performance.profitFactor)}
          valueColor={profitFactorColor(performance.profitFactor)}
        />
        <Metric
          label={t('trading.analytics.performance.avgWin')}
          value={formatCurrency(performance.avgWin)}
          valueColor={pnlColor(performance.avgWin)}
        />
        <Metric
          label={t('trading.analytics.performance.avgLoss')}
          value={formatCurrency(performance.avgLoss)}
          valueColor={pnlColor(performance.avgLoss)}
        />
      </Grid>

      <Grid templateColumns="repeat(3, 1fr)" gap={2}>
        <Metric
          label={t('trading.analytics.performance.maxDrawdown')}
          value={performance.maxDrawdown > 0 ? `-${performance.maxDrawdown.toFixed(2)}%` : '0.00%'}
          valueColor={pnlColor(-performance.maxDrawdown)}
        />
        <Metric
          label={t('trading.analytics.performance.largestWin')}
          value={formatCurrency(performance.largestWin)}
          valueColor={pnlColor(performance.largestWin)}
        />
        <Metric
          label={t('trading.analytics.performance.largestLoss')}
          value={formatCurrency(performance.largestLoss)}
          valueColor={pnlColor(performance.largestLoss)}
        />
      </Grid>

      <Grid templateColumns="repeat(3, 1fr)" gap={2}>
        <Metric
          label={t('analytics.totalFees')}
          value={formatCurrency(performance.totalFees)}
          valueColor={pnlColor(performance.totalFees)}
        />
        <Metric
          label={t('analytics.totalFunding')}
          value={formatCurrency(performance.totalFunding)}
          valueColor={pnlColor(performance.totalFunding)}
        />
        <Metric
          label={t('analytics.avgDuration')}
          value={formatTradeDuration(daily.avgTradeDurationHours, durationUnits)}
        />
      </Grid>

      <Grid templateColumns="repeat(3, 1fr)" gap={2}>
        <Metric
          label={t('trading.analytics.performance.dayWinRate')}
          value={`${daily.dayWinRate.toFixed(1)}%`}
          subtext={`${daily.winningDays}W / ${daily.losingDays}L / ${daily.breakevenDays}B`}
        />
        <Metric
          label={t('trading.analytics.performance.avgProfitPerDay')}
          value={formatCurrency(daily.avgProfitPerDay)}
          valueColor={pnlColor(daily.avgProfitPerDay)}
        />
        <Metric
          label={t('trading.analytics.performance.avgLossPerDay')}
          value={formatCurrency(-daily.avgLossPerDay)}
          valueColor={pnlColor(-daily.avgLossPerDay)}
        />
      </Grid>
    </Stack>
  );
};
