import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ADX_TREND_THRESHOLD, getAdxColor } from '../../tabs/marketIndicatorUtils';
import { MARKET_REFRESH } from './constants';
import { ChangeBadge, IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

interface TrendStrength {
  isChoppy: boolean;
  isStrongTrend: boolean;
}

const TrendBadge = ({ isChoppy, isStrongTrend }: TrendStrength): ReactElement => {
  const { t } = useTranslation();
  if (isChoppy) return <IndicatorBadge palette="red">{t('marketSidebar.adxTrend.choppy')}</IndicatorBadge>;
  if (isStrongTrend) return <IndicatorBadge palette="green">{t('marketSidebar.adxTrend.strong')}</IndicatorBadge>;
  return <IndicatorBadge palette="yellow">{t('marketSidebar.adxTrend.weak')}</IndicatorBadge>;
};

export const AdxPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getBtcAdxTrendStrength.useQuery({ interval: '12h' }, MARKET_REFRESH);
  const palette = getAdxColor(data?.adx ?? null);

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.adx')}
      badges={data && (
        <IndicatorBadges flexWrap="wrap">
          <IndicatorBadge palette={palette}>ADX: {data.adx?.toFixed(1) ?? 'N/A'}</IndicatorBadge>
          <TrendBadge isChoppy={data.isChoppy} isStrongTrend={data.isStrongTrend} />
          <ChangeBadge change={data.change24h} />
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="adx"
        points={data?.history}
        dataKey="value"
        palette={palette}
        seriesName="ADX"
        formatValue={(value) => value.toFixed(1)}
        yDomain={[0, 100]}
        referenceLevels={[{ y: ADX_TREND_THRESHOLD }]}
      />
    </MarketIndicatorPanelShell>
  );
};
