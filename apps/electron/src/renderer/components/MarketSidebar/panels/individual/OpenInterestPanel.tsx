import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLargeNumber } from '../../tabs/marketIndicatorUtils';
import { MARKET_REFRESH } from './constants';
import { ChangeBadge, IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

export const OpenInterestPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getOpenInterest.useQuery({ symbol: 'BTCUSDT' }, MARKET_REFRESH);
  const current = data?.current ?? null;

  return (
    <MarketIndicatorPanelShell
      title={`${t('marketSidebar.indicators.openInterest')} (BTC)`}
      badges={current !== null && (
        <IndicatorBadges>
          <IndicatorBadge palette="blue">{formatLargeNumber(current)}</IndicatorBadge>
          <ChangeBadge change={data?.change24h ?? null} unit="%" />
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="oi"
        points={data?.history}
        dataKey="value"
        palette="blue"
        seriesName="OI"
        formatValue={formatLargeNumber}
      />
    </MarketIndicatorPanelShell>
  );
};
