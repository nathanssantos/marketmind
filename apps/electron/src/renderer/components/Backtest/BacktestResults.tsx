import { Grid, HStack, Text, VStack } from '@chakra-ui/react';
import type { BacktestConfig, BacktestMetrics } from '@marketmind/types';
import { Button, MetricCard } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const EVEN_WIN_RATE = 50;

export interface StoredBacktestResult {
  config?: Partial<BacktestConfig>;
  metrics?: Partial<BacktestMetrics>;
}

interface BacktestResultsProps {
  result: StoredBacktestResult;
  onRunAnother: () => void;
}

export const BacktestResults = ({ result: { config = {}, metrics = {} }, onRunAnother }: BacktestResultsProps): ReactElement => {
  const { t } = useTranslation();
  const {
    totalTrades = 0,
    winRate = 0,
    totalPnl = 0,
    totalPnlPercent = 0,
    maxDrawdownPercent = 0,
    profitFactor = 0,
    avgWin = 0,
    avgLoss = 0,
    sharpeRatio = 0,
  } = metrics;
  const { symbol, interval, startDate, endDate, initialCapital = 0, marketType } = config;

  return (
    <VStack align="stretch" gap={3}>
      <HStack justify="space-between">
        <VStack align="start" gap={0}>
          <Text fontSize="md" fontWeight="semibold">{t('backtest.results.title')}</Text>
          <Text fontSize="xs" color="fg.muted">
            {symbol} · {interval} · {startDate} → {endDate}
          </Text>
        </VStack>
        <Button size="2xs" variant="outline" onClick={onRunAnother} px={3}>
          {t('backtest.results.runAnother')}
        </Button>
      </HStack>

      <Grid templateColumns={{ base: 'repeat(2, 1fr)', md: 'repeat(5, 1fr)' }} gap={3}>
        <MetricCard label={t('backtest.results.totalTrades')} value={totalTrades} format="number" size="sm" />
        <MetricCard
          label={t('backtest.results.winRate')}
          value={`${winRate.toFixed(1)}%`}
          format="number"
          size="sm"
          trend={winRate >= EVEN_WIN_RATE ? 'up' : 'down'}
        />
        <MetricCard
          label={t('backtest.results.totalPnl')}
          value={totalPnlPercent}
          format="percent"
          size="sm"
          colorByValue
        />
        <MetricCard
          label={t('backtest.results.maxDrawdown')}
          value={maxDrawdownPercent}
          format="percent"
          size="sm"
          trend="down"
        />
        <MetricCard
          label={t('backtest.results.profitFactor')}
          value={Number(profitFactor.toFixed(2))}
          format="number"
          size="sm"
          trend={profitFactor >= 1 ? 'up' : 'down'}
        />
      </Grid>

      <Grid templateColumns={{ base: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' }} gap={3}>
        <MetricCard
          label={t('backtest.results.finalEquity')}
          value={initialCapital + totalPnl}
          format="currency"
          currency={marketType === 'SPOT' ? 'USDT' : 'USD'}
          size="sm"
        />
        <MetricCard label={t('backtest.results.avgWin')} value={avgWin} format="number" size="sm" />
        <MetricCard label={t('backtest.results.avgLoss')} value={avgLoss} format="number" size="sm" />
        <MetricCard
          label={t('backtest.results.sharpeRatio')}
          value={Number(sharpeRatio.toFixed(2))}
          format="number"
          size="sm"
        />
      </Grid>
    </VStack>
  );
};
