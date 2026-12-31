import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { getAltSeasonColor } from '../../tabs/marketIndicatorUtils';
import { MARKET_REFRESH } from './constants';
import { ChangeBadge, IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

const BALANCED_INDEX = 50;

const SEASON_LABEL_KEYS: Partial<Record<string, string>> = {
  ALT_SEASON: 'marketSidebar.altSeason.altSeason',
  BTC_SEASON: 'marketSidebar.altSeason.btcSeason',
};

export const AltcoinSeasonPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getAltcoinSeasonIndex.useQuery(undefined, MARKET_REFRESH);
  const palette = getAltSeasonColor(data?.seasonType ?? '');

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.altcoinSeason')}
      badges={data && (
        <IndicatorBadges flexWrap="wrap">
          <IndicatorBadge palette={palette}>{t(SEASON_LABEL_KEYS[data.seasonType] ?? 'common.neutral')}</IndicatorBadge>
          <IndicatorBadge palette="gray">{t('marketSidebar.altSeason.index')}: {data.altSeasonIndex.toFixed(0)}%</IndicatorBadge>
          <ChangeBadge change={data.change24h} />
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="altSeason"
        points={data?.history}
        dataKey="value"
        palette={palette}
        seriesName={t('marketSidebar.altSeason.index')}
        formatValue={(value) => `${value.toFixed(0)}%`}
        yDomain={[0, 100]}
        referenceLevels={[{ y: BALANCED_INDEX }]}
      />
    </MarketIndicatorPanelShell>
  );
};
