import { Box, Flex, HStack, Portal, Stack, Text } from '@chakra-ui/react';
import type { StrategySignal } from '@marketmind/trading-core';
import { Badge, CloseButton } from '@renderer/components/ui';
import { useStrategyName } from '@renderer/hooks/useStrategyName';
import { formatChartPrice } from '@renderer/utils/formatters';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const ANCHOR_GAP_PX = 8;

export interface StrategySignalPopoverProps {
  anchor: { x: number; y: number };
  signal: StrategySignal;
  onClose: () => void;
}

const formatResult = (resultR: number): string => `${resultR >= 0 ? '+' : ''}${resultR.toFixed(2)}R`;

export const StrategySignalPopover = ({ anchor, signal, onClose }: StrategySignalPopoverProps): ReactElement => {
  const { t } = useTranslation();
  const strategyName = useStrategyName();
  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: anchor.x + ANCHOR_GAP_PX, top: anchor.y + ANCHOR_GAP_PX });

  useLayoutEffect(() => {
    const card = cardRef.current?.getBoundingClientRect();
    if (!card) return;
    const fit = (start: number, size: number, limit: number): number =>
      start + ANCHOR_GAP_PX + size > limit ? Math.max(ANCHOR_GAP_PX, start - ANCHOR_GAP_PX - size) : start + ANCHOR_GAP_PX;
    setPosition({
      left: fit(anchor.x, card.width, window.innerWidth),
      top: fit(anchor.y, card.height, window.innerHeight),
    });
  }, [anchor.x, anchor.y, signal]);

  useEffect(() => {
    const closeOnOutsidePress = (event: MouseEvent): void => {
      if (event.target instanceof Node && cardRef.current?.contains(event.target)) return;
      onClose();
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [onClose]);

  const isLong = signal.direction === 'LONG';
  const resultColor = (signal.resultR ?? 0) >= 0 ? 'trading.profit' : 'trading.loss';
  const rows = [
    { label: t('chart.strategies.signal.entry'), value: formatChartPrice(signal.entryPrice) },
    { label: t('chart.strategies.signal.stop'), value: formatChartPrice(signal.stopLoss) },
    ...(signal.takeProfit === null
      ? []
      : [{ label: t('chart.strategies.signal.target'), value: formatChartPrice(signal.takeProfit) }]),
    ...(signal.exitPrice === null || signal.exitReason === null
      ? []
      : [
          {
            label: t(`chart.strategies.signal.exit.${signal.exitReason}`),
            value: formatChartPrice(signal.exitPrice),
          },
        ]),
  ];

  return (
    <Portal>
      <Box ref={cardRef} position="fixed" top={`${position.top}px`} left={`${position.left}px`} zIndex="popover">
        <Stack
          gap={2}
          p={3}
          minW="240px"
          maxW="320px"
          bg="bg.panel"
          borderWidth="1px"
          borderColor="border"
          borderRadius="md"
          boxShadow="lg"
          data-testid="strategy-signal-popover"
        >
          <Flex align="flex-start" justify="space-between" gap={2}>
            <Stack gap={1}>
              <Text fontSize="sm" fontWeight="semibold" lineHeight="1.2">
                {strategyName(signal.strategyId)}
              </Text>
              <HStack gap={1.5}>
                <Badge size="xs" variant="subtle" colorPalette={isLong ? 'green' : 'red'}>
                  {t(isLong ? 'chart.strategies.signal.long' : 'chart.strategies.signal.short')}
                </Badge>
                <Text fontSize="2xs" color="fg.muted" fontVariantNumeric="tabular-nums">
                  {new Date(signal.entryTime).toLocaleString()}
                </Text>
              </HStack>
            </Stack>
            <CloseButton size="2xs" onClick={onClose} aria-label={t('common.close')} />
          </Flex>
          <Stack gap={1}>
            {rows.map(({ label, value }) => (
              <Flex key={label} justify="space-between" gap={4} fontSize="xs">
                <Text color="fg.muted">{label}</Text>
                <Text fontVariantNumeric="tabular-nums">{value}</Text>
              </Flex>
            ))}
            <Flex justify="space-between" gap={4} fontSize="xs" fontWeight="semibold">
              <Text>{t('chart.strategies.signal.result')}</Text>
              {signal.resultR === null ? (
                <Text>{t('chart.strategies.signal.open')}</Text>
              ) : (
                <Text color={resultColor} fontVariantNumeric="tabular-nums">
                  {formatResult(signal.resultR)}
                </Text>
              )}
            </Flex>
          </Stack>
          <Text fontSize="2xs" color="fg.muted" lineHeight="1.4">
            {t('chart.strategies.signal.resultNote')}
          </Text>
        </Stack>
      </Box>
    </Portal>
  );
};
