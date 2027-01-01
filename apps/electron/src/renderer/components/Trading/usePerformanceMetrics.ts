import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import type { RouterOutputs } from '../../services/trpc';
import { convertUsdtToBrl, useCurrencyStore } from '../../store/currencyStore';
import { formatBRL, formatRatio, formatSignedPercent, formatWalletCurrencyWithSign } from '../../utils/currencyFormatter';
import { pnlColor } from '../../utils/pnlColor';
import { formatTradeDuration } from '../../utils/tradeDuration';
import type { DataCard } from '../ui';

type Performance = RouterOutputs['analytics']['getPerformance'];
type DailyStats = Pick<
  Performance,
  'avgTradeDurationHours' | 'dayWinRate' | 'winningDays' | 'losingDays' | 'breakevenDays' | 'avgProfitPerDay' | 'avgLossPerDay'
>;

export type PerformanceMetric = ComponentProps<typeof DataCard> & { label: string };

const PERFORMANCE_TEXTS = 'trading.analytics.performance';

const dailyStatsOf = (stats: { [Stat in keyof DailyStats]?: number | null }): DailyStats => ({
  avgTradeDurationHours: stats.avgTradeDurationHours ?? 0,
  dayWinRate: stats.dayWinRate ?? 0,
  winningDays: stats.winningDays ?? 0,
  losingDays: stats.losingDays ?? 0,
  breakevenDays: stats.breakevenDays ?? 0,
  avgProfitPerDay: stats.avgProfitPerDay ?? 0,
  avgLossPerDay: stats.avgLossPerDay ?? 0,
});

const profitFactorColor = (ratio: number | null, losingTrades: number): string => {
  if (ratio === null) return 'trading.profit';
  return ratio === 0 && losingTrades === 0 ? 'fg.muted' : pnlColor(ratio - 1);
};

export const usePerformanceMetrics = (currency: string): ((performance: Performance) => PerformanceMetric[][]) => {
  const { t } = useTranslation();
  const usdtBrlRate = useCurrencyStore((s) => s.usdtBrlRate);
  const showBrlValues = useCurrencyStore((s) => s.showBrlValues);

  const formatCurrency = (value: number): string => formatWalletCurrencyWithSign(value, currency);

  const moneyMetric = (labelKey: string, amount: number): PerformanceMetric => ({
    label: t(labelKey),
    value: formatCurrency(amount),
    valueColor: pnlColor(amount),
  });

  const netResultMetric = ({ netPnL, grossPnL, totalFees, totalFunding }: Performance): PerformanceMetric => {
    const net = moneyMetric(`${PERFORMANCE_TEXTS}.netPnL`, netPnL);
    const parts = [
      { label: t(`${PERFORMANCE_TEXTS}.grossPnL`), amount: grossPnL },
      { label: t(`${PERFORMANCE_TEXTS}.fees`), amount: totalFees },
      ...(totalFunding === 0 ? [] : [{ label: t(`${PERFORMANCE_TEXTS}.funding`), amount: totalFunding }]),
    ];
    return {
      ...net,
      value: showBrlValues ? `${formatCurrency(netPnL)} (${formatBRL(convertUsdtToBrl(Math.abs(netPnL), usdtBrlRate))})` : net.value,
      subtext: parts.map(({ label, amount }) => `${label}: ${formatCurrency(amount)}`).join(' · '),
    };
  };

  const dailyMetrics = (stats: DailyStats): PerformanceMetric[] => {
    const { dayWinRate, winningDays, losingDays, breakevenDays, avgProfitPerDay, avgLossPerDay } = stats;
    return [
      {
        label: t(`${PERFORMANCE_TEXTS}.dayWinRate`),
        value: `${dayWinRate.toFixed(1)}%`,
        subtext: `${winningDays}W / ${losingDays}L / ${breakevenDays}B`,
      },
      moneyMetric(`${PERFORMANCE_TEXTS}.avgProfitPerDay`, avgProfitPerDay),
      moneyMetric(`${PERFORMANCE_TEXTS}.avgLossPerDay`, -avgLossPerDay),
    ];
  };

  return (performance) => {
    const dailyStats = dailyStatsOf(performance);
    return [
      [
        {
          label: t(`${PERFORMANCE_TEXTS}.totalReturn`),
          value: formatSignedPercent(performance.totalReturn),
          valueColor: pnlColor(performance.totalReturn),
        },
        netResultMetric(performance),
        {
          label: t(`${PERFORMANCE_TEXTS}.winRate`),
          value: `${performance.winRate.toFixed(1)}%`,
          subtext: `${performance.winningTrades}W / ${performance.losingTrades}L`,
        },
      ],
      [
        {
          label: t(`${PERFORMANCE_TEXTS}.profitFactor`),
          value: formatRatio(performance.profitFactor),
          valueColor: profitFactorColor(performance.profitFactor, performance.losingTrades),
        },
        moneyMetric(`${PERFORMANCE_TEXTS}.avgWin`, performance.avgWin),
        moneyMetric(`${PERFORMANCE_TEXTS}.avgLoss`, performance.avgLoss),
      ],
      [
        {
          label: t(`${PERFORMANCE_TEXTS}.maxDrawdown`),
          value: performance.maxDrawdown > 0 ? `-${performance.maxDrawdown.toFixed(2)}%` : '0.00%',
          valueColor: pnlColor(-performance.maxDrawdown),
        },
        moneyMetric(`${PERFORMANCE_TEXTS}.largestWin`, performance.largestWin),
        moneyMetric(`${PERFORMANCE_TEXTS}.largestLoss`, performance.largestLoss),
      ],
      [
        moneyMetric('analytics.totalFees', performance.totalFees),
        moneyMetric('analytics.totalFunding', performance.totalFunding),
        {
          label: t('analytics.avgDuration'),
          value: formatTradeDuration(dailyStats.avgTradeDurationHours, {
            minutes: (minutes) => t('analytics.durationMinutes', { minutes }),
            hours: (hours) => t('analytics.durationHours', { hours }),
          }),
        },
      ],
      dailyMetrics(dailyStats),
    ];
  };
};
