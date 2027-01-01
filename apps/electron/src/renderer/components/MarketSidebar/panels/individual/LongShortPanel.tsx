import { Flex, Stack, Text } from '@chakra-ui/react';
import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { MARKET_REFRESH } from './constants';
import { IndicatorBadge, IndicatorBadges } from './IndicatorBadges';
import { IndicatorHistoryChart } from './IndicatorHistoryChart';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

export const LongShortPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getLongShortRatio.useQuery({ symbol: 'BTCUSDT', period: '1h' }, MARKET_REFRESH);
  const accounts = data?.global;

  return (
    <MarketIndicatorPanelShell
      title={`${t('marketSidebar.indicators.longShortRatio')} (BTC)`}
      badges={accounts && (
        <IndicatorBadges>
          <IndicatorBadge palette="green">{t('analytics.long')}: {(accounts.longAccount * 100).toFixed(0)}%</IndicatorBadge>
          <IndicatorBadge palette="red">{t('analytics.short')}: {(accounts.shortAccount * 100).toFixed(0)}%</IndicatorBadge>
        </IndicatorBadges>
      )}
      isLoading={isLoading}
      hasData={!!data?.globalHistory.length}
    >
      <Stack h="100%" gap={1}>
        <Flex flex={1} minH={0}>
          <IndicatorHistoryChart
            id="ls"
            points={data?.globalHistory}
            dataKey="longAccount"
            palette="green"
            seriesName="Long"
            formatValue={(value) => `${(value * 100).toFixed(1)}%`}
            yDomain={[0, 1]}
            referenceLevels={[{ y: 0.5 }]}
          />
        </Flex>
        {data?.topTraders && (
          <Text fontSize="2xs" color="fg.muted" flexShrink={0}>
            {t('marketSidebar.indicators.topTraders')}: {(data.topTraders.longAccount * 100).toFixed(1)}% / {(data.topTraders.shortAccount * 100).toFixed(1)}%
          </Text>
        )}
      </Stack>
    </MarketIndicatorPanelShell>
  );
};
