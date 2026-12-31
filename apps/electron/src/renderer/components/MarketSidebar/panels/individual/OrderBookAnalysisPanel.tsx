import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { Badge } from '@renderer/components/ui';
import { trpc } from '@renderer/utils/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLargeNumber, getOrderBookPressureColor } from '../../tabs/marketIndicatorUtils';
import { LIVE_REFRESH } from './constants';
import { MarketIndicatorPanelShell } from './MarketIndicatorPanelShell';

const PRESSURE_LABEL_KEYS: Partial<Record<string, string>> = {
  BUYING: 'marketSidebar.orderBook.buying',
  SELLING: 'marketSidebar.orderBook.selling',
};

export const OrderBookAnalysisPanel = (): ReactElement => {
  const { t } = useTranslation();
  const { data, isLoading } = trpc.autoTrading.getOrderBookAnalysis.useQuery(
    { symbol: 'BTCUSDT', marketType: 'FUTURES' },
    LIVE_REFRESH,
  );

  const bidVolume = data?.bidVolume ?? 0;
  const askVolume = data?.askVolume ?? 0;

  return (
    <MarketIndicatorPanelShell
      title={t('marketSidebar.indicators.orderBookPressure')}
      badges={
        data ? (
          <Flex align="center" gap={2} flexWrap="wrap">
            <Badge colorPalette={getOrderBookPressureColor(data.pressure)} size="xs" px={2}>
              {t(PRESSURE_LABEL_KEYS[data.pressure] ?? 'common.neutral')}
            </Badge>
            <Badge colorPalette="gray" size="xs" px={2}>
              {t('marketSidebar.orderBook.ratio', { ratio: data.imbalanceRatio.toFixed(2) })}
            </Badge>
          </Flex>
        ) : undefined
      }
      isLoading={isLoading}
      hasData={!!data}
    >
      <Stack h="100%" gap={3} justify="center">
        <Box>
          <Flex justify="space-between" fontSize="2xs" color="fg.muted" mb={1}>
            <Text>{t('marketSidebar.orderBook.bids', { volume: formatLargeNumber(bidVolume) })}</Text>
            <Text>{t('marketSidebar.orderBook.asks', { volume: formatLargeNumber(askVolume) })}</Text>
          </Flex>
          <Flex h="8px" borderRadius="full" overflow="hidden" bg="bg.muted">
            <Box flexGrow={bidVolume || 1} bg="trading.profit" />
            <Box flexGrow={askVolume || 1} bg="trading.loss" />
          </Flex>
        </Box>
        <Flex justify="space-between" fontSize="xs">
          <Text color="fg.muted">{t('orderFlow.metric.spread')}</Text>
          <Text fontFamily="mono">{(data?.spreadPercent ?? 0).toFixed(4)}%</Text>
        </Flex>
        {data && (data.bidWalls.length > 0 || data.askWalls.length > 0) && (
          <Flex justify="space-between" fontSize="xs">
            <Text color="fg.muted">{t('marketSidebar.orderBook.walls')}</Text>
            <Text fontFamily="mono">
              {t('marketSidebar.orderBook.wallCounts', { bids: data.bidWalls.length, asks: data.askWalls.length })}
            </Text>
          </Flex>
        )}
      </Stack>
    </MarketIndicatorPanelShell>
  );
};
