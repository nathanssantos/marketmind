import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { getAltSeasonColor } from '../../tabs/marketIndicatorUtils';
import { MARKET_REFRESH } from './constants';
import { ChangeBadge, IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

const BALANCED_INDEX = 50;

const SEASON_LABELS: Partial<Record<string, string>> = {
  ALT_SEASON: 'Alt Season',
  BTC_SEASON: 'BTC Season',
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
          <IndicatorBadge palette={palette}>{SEASON_LABELS[data.seasonType] ?? 'Neutral'}</IndicatorBadge>
          <IndicatorBadge palette="gray">Index: {data.altSeasonIndex.toFixed(0)}%</IndicatorBadge>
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
        seriesName="Index"
        formatValue={(value) => `${value.toFixed(0)}%`}
        yDomain={[0, 100]}
        referenceLevels={[{ y: BALANCED_INDEX }]}
      />
    </MarketIndicatorPanelShell>
  );
};
