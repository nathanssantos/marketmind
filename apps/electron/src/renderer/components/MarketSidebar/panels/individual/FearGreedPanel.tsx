import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FEAR_GREED_LEVELS, getFearGreedColor } from '../../tabs/marketIndicatorUtils';
import { DAILY_METRIC_REFRESH } from './constants';
import { IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

const NEUTRAL_INDEX = 50;
const LEVEL_LINE_OPACITY = 0.35;

const LEVEL_LINES = FEAR_GREED_LEVELS.slice(0, -1).map(({ max, color }) => ({
  y: max,
  palette: color,
  opacity: LEVEL_LINE_OPACITY,
}));

export const FearGreedPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getFearGreedIndex.useQuery(undefined, DAILY_METRIC_REFRESH);
  const current = data?.current;
  const palette = getFearGreedColor(current?.value ?? NEUTRAL_INDEX);

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.fearGreed')}
      badges={current && (
        <IndicatorBadges>
          <IndicatorBadge palette={palette}>
            {current.value} - {current.valueClassification}
          </IndicatorBadge>
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="fearGreed"
        points={data?.history}
        dataKey="value"
        palette={palette}
        seriesName="Fear & Greed"
        formatValue={String}
        yDomain={[0, 100]}
        referenceLevels={LEVEL_LINES}
      />
    </MarketIndicatorPanelShell>
  );
};
