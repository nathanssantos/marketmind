import { Box, Flex, Spinner, Stack, Text } from '@chakra-ui/react';
import type { StrategyPerformanceStats, StrategyVisualizationData, TriggerCandleSnapshot, TriggerIndicatorValues } from '@marketmind/types';
import { Badge, Popover, Table } from '@renderer/components/ui';
import { trpc } from '@renderer/services/trpc';
import { useQuery } from '@tanstack/react-query';
import { memo, useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface StrategyInfoPopoverProps {
  executionId: string;
  symbol: string;
  children: ReactNode;
}

const HOVER_DELAY = 150;
const MAX_INDICATORS = 6;
const BREAK_EVEN_WIN_RATE = 50;
const VISUALIZATION_STALE_MS = 600_000;

const CandlePatternTable = memo(({ candles }: { candles: TriggerCandleSnapshot[] | null }) => {
  const { t } = useTranslation();

  if (!candles || candles.length === 0) {
    return <Text color="fg.muted" fontSize="xs">{t('strategyInfo.noCandleData')}</Text>;
  }

  return (
    <Table.Root size="sm">
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeader px={1} py={1}>#</Table.ColumnHeader>
          <Table.ColumnHeader px={1} py={1}>O</Table.ColumnHeader>
          <Table.ColumnHeader px={1} py={1}>H</Table.ColumnHeader>
          <Table.ColumnHeader px={1} py={1}>L</Table.ColumnHeader>
          <Table.ColumnHeader px={1} py={1}>C</Table.ColumnHeader>
          <Table.ColumnHeader px={1} py={1}>{t('chart.candleRow.volume')}</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {candles.map((candle) => (
          <Table.Row key={candle.offset}>
            <Table.Cell px={1} py={1} fontWeight="bold">{candle.offset}</Table.Cell>
            <Table.Cell px={1} py={1}>{candle.open.toFixed(2)}</Table.Cell>
            <Table.Cell px={1} py={1}>{candle.high.toFixed(2)}</Table.Cell>
            <Table.Cell px={1} py={1}>{candle.low.toFixed(2)}</Table.Cell>
            <Table.Cell px={1} py={1}>{candle.close.toFixed(2)}</Table.Cell>
            <Table.Cell px={1} py={1}>{(candle.volume / 1000).toFixed(1)}K</Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
});

CandlePatternTable.displayName = 'CandlePatternTable';

const IndicatorValues = memo(({ indicators }: { indicators: TriggerIndicatorValues | null }) => {
  const { t } = useTranslation();
  const displayIndicators = Object.entries(indicators ?? {}).slice(0, MAX_INDICATORS);

  if (displayIndicators.length === 0) return null;

  return (
    <Box>
      <Text fontSize="xs" fontWeight="medium" mb={1}>{t('strategyInfo.indicators')}</Text>
      <Flex gap={2} flexWrap="wrap">
        {displayIndicators.map(([key, value]) => (
          <Badge key={key} size="xs" colorPalette="gray">
            {key}: {typeof value === 'number' ? value.toFixed(2) : '-'}
          </Badge>
        ))}
      </Flex>
    </Box>
  );
});

IndicatorValues.displayName = 'IndicatorValues';

const PerformanceStats = memo(({ performance }: { performance: StrategyPerformanceStats | null }) => {
  const { t } = useTranslation();

  if (!performance) return null;

  const { totalTrades, winRate, avgRiskReward } = performance;

  return (
    <Flex gap={3} fontSize="xs">
      <Box>
        <Text color="fg.muted">{t('strategyInfo.trades')}</Text>
        <Text fontWeight="medium">{totalTrades}</Text>
      </Box>
      <Box>
        <Text color="fg.muted">{t('strategyInfo.winRate')}</Text>
        <Text fontWeight="medium" color={winRate >= BREAK_EVEN_WIN_RATE ? 'trading.profit' : 'trading.loss'}>
          {winRate.toFixed(1)}%
        </Text>
      </Box>
      <Box>
        <Text color="fg.muted">{t('strategyInfo.avgRR')}</Text>
        <Text fontWeight="medium">{avgRiskReward.toFixed(2)}</Text>
      </Box>
    </Flex>
  );
});

PerformanceStats.displayName = 'PerformanceStats';

const PopoverContent = memo(({ data, isLoading }: { data: StrategyVisualizationData | null; isLoading: boolean }) => {
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <Flex p={4} justify="center" align="center">
        <Spinner size="sm" />
      </Flex>
    );
  }

  if (!data) {
    return (
      <Box p={4}>
        <Text color="fg.muted" fontSize="sm">{t('strategyInfo.noData')}</Text>
      </Box>
    );
  }

  return (
    <Stack gap={3} p={3} maxH="400px" overflowY="auto">
      <Box>
        <Flex justify="space-between" align="center" mb={1}>
          <Text fontWeight="semibold" fontSize="sm">{data.strategyName}</Text>
        </Flex>
      </Box>

      <Box>
        <Text fontSize="xs" fontWeight="medium" mb={1}>{t('strategyInfo.candlePattern')}</Text>
        <CandlePatternTable candles={data.patternCandles} />
      </Box>

      <IndicatorValues indicators={data.indicatorValues} />

      <PerformanceStats performance={data.performance} />
    </Stack>
  );
});

PopoverContent.displayName = 'PopoverContent';

export const StrategyInfoPopover = memo(({
  executionId,
  symbol,
  children,
}: StrategyInfoPopoverProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['tradeVisualization', executionId],
    queryFn: () => trpc.setupDetection.getTradeVisualizationData.query({
      executionId,
      symbol,
    }),
    enabled: isOpen,
    staleTime: VISUALIZATION_STALE_MS,
  });

  const handleMouseEnter = useCallback(() => {
    hoverTimeoutRef.current = setTimeout(() => {
      setIsOpen(true);
    }, HOVER_DELAY);
  }, []);

  const handleMouseLeave = useCallback(() => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setIsOpen(false);
  }, []);

  return (
    <Box
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      display="inline-block"
    >
      <Popover
        trigger={<Box cursor="pointer">{children}</Box>}
        open={isOpen}
        width="360px"
        positioning={{ placement: 'right-start' }}
      >
        <PopoverContent data={data ?? null} isLoading={isLoading} />
      </Popover>
    </Box>
  );
});

StrategyInfoPopover.displayName = 'StrategyInfoPopover';
