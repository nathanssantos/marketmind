import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { MVRV_OVERHEATED, getMvrvColor } from '../../tabs/marketIndicatorUtils';
import { DAILY_METRIC_REFRESH } from './constants';
import { IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

const describeMvrv = (ratio: number): string => {
  if (ratio >= MVRV_OVERHEATED) return 'Overheated';
  return ratio >= 1 ? 'Above Realized' : 'Below Realized';
};

export const MvrvPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getMvrvRatio.useQuery(undefined, DAILY_METRIC_REFRESH);
  const current = data?.current ?? null;
  const palette = getMvrvColor(current);

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.mvrv')}
      badges={current !== null && (
        <IndicatorBadges>
          <IndicatorBadge palette={palette}>{current.toFixed(2)}</IndicatorBadge>
          <IndicatorBadge palette="gray">{describeMvrv(current)}</IndicatorBadge>
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.history.length}
    >
      <IndicatorHistoryChart
        id="mvrv"
        points={data?.history}
        dataKey="value"
        palette={palette}
        seriesName="MVRV"
        formatValue={(value) => value.toFixed(2)}
        yDomain={[0, 'auto']}
        referenceLevels={[{ y: 1 }]}
      />
    </MarketIndicatorPanelShell>
  );
};
