import { Box, Flex } from '@chakra-ui/react';
import { ChartCanvas } from '@renderer/components/Chart/ChartCanvas';
import { ErrorMessage, LoadingSpinner } from '@renderer/components/ui';
import { useKlinePagination } from '@renderer/hooks/useKlinePagination';
import { useKlineLiveStream } from '@renderer/hooks/useKlineLiveStream';
import type { MarketType, TimeInterval } from '@marketmind/types';
import type { ChartPanelConfig } from '@shared/types/layout';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

interface ChartPanelContentProps {
  symbol: string;
  marketType: MarketType;
  panelConfig: ChartPanelConfig;
}

export const ChartPanelContent = memo(({ symbol, marketType, panelConfig }: ChartPanelContentProps) => {
  const { t } = useTranslation();
  const interval = panelConfig.timeframe as TimeInterval;
  const {
    allKlines: paginatedKlines,
    hasMore,
    loadOlderKlines,
    isInitialLoading,
    error,
    refetch,
  } = useKlinePagination({
    symbol,
    interval,
    marketType,
    enabled: !!symbol,
  });

  const marketData = useMemo(() => {
    if (paginatedKlines.length === 0) return null;
    return { symbol, interval: panelConfig.timeframe, klines: paginatedKlines };
  }, [paginatedKlines, symbol, panelConfig.timeframe]);

  const { displayKlines, klineSource } = useKlineLiveStream({
    symbol,
    timeframe: interval,
    marketType,
    baseKlines: marketData?.klines,
    enabled: !!marketData,
    refetchKlines: refetch,
  });

  const onNearLeftEdge = useCallback(() => {
    void loadOlderKlines();
  }, [loadOlderKlines]);

  if (isInitialLoading) return <LoadingSpinner />;

  if (error) {return (
    <Flex align="center" justify="center" h="100%">
      <ErrorMessage title={t('panels.loadFailed')} message={error.message} onRetry={() => window.location.reload()} />
    </Flex>
  );}

  if (!marketData) return <Box h="100%" />;

  return (
    <ChartCanvas
      klines={displayKlines}
      klineSource={klineSource}
      symbol={symbol}
      marketType={marketType}
      width="100%"
      height="100%"
      chartType={panelConfig.chartType}
      timeframe={panelConfig.timeframe}
      onNearLeftEdge={hasMore ? onNearLeftEdge : undefined}
      panelId={panelConfig.id}
    />
  );
});

ChartPanelContent.displayName = 'ChartPanelContent';
