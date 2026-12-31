import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { MARKET_REFRESH } from './constants';
import { ChangeBadge, IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

export const BtcDominancePanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getBtcDominance.useQuery(undefined, MARKET_REFRESH);
  const current = data?.current ?? null;

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.btcDominance')}
      badges={current !== null && (
        <IndicatorBadges>
          <IndicatorBadge palette="orange">{current.toFixed(1)}%</IndicatorBadge>
          <ChangeBadge change={data?.change24h ?? null} decimals={2} unit="%" />
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="dominance"
        points={data?.history}
        dataKey="dominance"
        palette="orange"
        seriesName="Dominance"
        formatValue={(value) => `${value.toFixed(2)}%`}
      />
    </MarketIndicatorPanelShell>
  );
};
