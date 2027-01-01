import { HStack, Stack, useToken } from '@chakra-ui/react';
import { Callout, LoadingSpinner, PanelHeader } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAnalytics } from '@renderer/hooks/useBackendAnalytics';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toChartPoint, type EquitySeries, type SeriesStyle } from './equityCurve';
import { EquityPlot } from './EquityPlot';
import { EquitySummary } from './EquitySummary';
import { SeriesLegendChip } from './SeriesLegendChip';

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
  const [profitColor, lossColor, warningColor] = useToken('colors', ['trading.profit', 'trading.loss', 'trading.warning']);

  const points = useMemo(() => {
    const initialCapital = parseFloat(initialBalance ?? '0');
    return equityCurve.map((point) => toChartPoint(point, initialCapital, i18n.language));
  }, [equityCurve, initialBalance, i18n.language]);

  const allSeries: SeriesStyle[] = [
    { series: 'cumulativePnl', label: t('analytics.cumulativePnl'), color: profitColor },
    { series: 'cumulativeFees', label: t('analytics.cumulativeFees'), color: lossColor },
    { series: 'cumulativeFunding', label: t('analytics.cumulativeFunding'), color: warningColor },
  ];

  if (isLoadingEquityCurve) return <LoadingSpinner />;

  const lastPoint = points.at(-1);
  if (!lastPoint || points.length === 1) {
    return (
      <Callout tone="neutral" compact>
        {t('trading.wallets.noTradesYet')}
      </Callout>
    );
  }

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
                onClick={() => setIsShown((shown) => ({ ...shown, [series]: !shown[series] }))}
              />
            ))}
          </HStack>
        }
      />
      <EquitySummary point={lastPoint} currency={currency} />
      <EquityPlot points={points} shownSeries={allSeries.filter(({ series }) => isShown[series])} currency={currency} />
    </Stack>
  );
});

EquityCurveChart.displayName = 'EquityCurveChart';
