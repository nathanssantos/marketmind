import { Grid, GridItem, HStack, Stack, Text } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import { DEFAULT_CURRENCY } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useBackendAnalytics } from '../../hooks/useBackendAnalytics';
import { type AnalyticsPeriod, useUIStore } from '../../store/uiStore';
import { Button, DataCard, LoadingSpinner, PanelHeader } from '../ui';
import { usePerformanceMetrics } from './usePerformanceMetrics';

const PERIODS: AnalyticsPeriod[] = ['day', 'week', 'month', 'all'];

interface PerformancePanelProps {
  walletId: string;
  currency?: string;
}

const PeriodButtons = (): ReactElement => {
  const { t } = useTranslation();
  const chosenPeriod = useUIStore((s) => s.performancePeriod);
  const setPeriod = useUIStore((s) => s.setPerformancePeriod);

  return (
    <HStack gap={2} flexWrap="wrap">
      {PERIODS.map((period) => (
        <Button
          key={period}
          size={MM.buttonSize.nav}
          onClick={() => setPeriod(period)}
          variant={period === chosenPeriod ? 'solid' : 'outline'}
          px={2}
        >
          {t(`trading.analytics.periods.${period}`)}
        </Button>
      ))}
    </HStack>
  );
};

export const PerformancePanel = ({ walletId, currency = DEFAULT_CURRENCY }: PerformancePanelProps): ReactElement => {
  const { t } = useTranslation();
  const period = useUIStore((s) => s.performancePeriod);
  const { performance, isLoadingPerformance } = useBackendAnalytics(walletId, period);
  const metricRowsOf = usePerformanceMetrics(currency);

  if (isLoadingPerformance) return <LoadingSpinner />;

  if (!performance) {
    return (
      <Text textAlign="center" color="fg.muted" py={8}>
        {t('trading.analytics.performance.noData')}
      </Text>
    );
  }

  return (
    <Stack gap={3}>
      <PanelHeader title={t('trading.analytics.performance.title')} action={<PeriodButtons />} />

      {metricRowsOf(performance).map((metrics) => (
        <Grid key={metrics[0]?.label} templateColumns="repeat(3, 1fr)" gap={2}>
          {metrics.map((metric) => (
            <GridItem key={metric.label}>
              <DataCard {...metric} />
            </GridItem>
          ))}
        </Grid>
      ))}
    </Stack>
  );
};
