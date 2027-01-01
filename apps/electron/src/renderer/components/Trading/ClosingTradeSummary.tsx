import { Box, Stack, Text } from '@chakra-ui/react';
import type { PositionSide } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface ClosingTradeSummaryProps {
  trade: { symbol: string; side: PositionSide; entryPrice: string };
  currentPrice: number | null;
  entriesToClose: number;
}

const percentChangeOf = (side: PositionSide, entryPrice: number, currentPrice: number): number => {
  const priceChange = currentPrice - entryPrice;
  return ((side === 'LONG' ? priceChange : -priceChange) / entryPrice) * 100;
};

export const ClosingTradeSummary = ({ trade, currentPrice, entriesToClose }: ClosingTradeSummaryProps): ReactElement => {
  const { t } = useTranslation();
  const entryPrice = parseFloat(trade.entryPrice);
  const percentChange = currentPrice === null ? null : percentChangeOf(trade.side, entryPrice, currentPrice);

  return (
    <Stack gap={2}>
      {currentPrice !== null && (
        <Text fontSize="sm" color="fg.muted">
          {t('trading.dialogs.chartClose.description', {
            side: trade.side,
            entry: entryPrice.toFixed(2),
            current: currentPrice.toFixed(2),
          })}
        </Text>
      )}
      {percentChange !== null && (
        <Box fontSize="lg" fontWeight="bold" color={percentChange >= 0 ? 'trading.profit' : 'trading.loss'}>
          {percentChange >= 0 ? '+' : ''}{percentChange.toFixed(2)}%
        </Box>
      )}
      {entriesToClose > 1 && (
        <Text fontSize="sm" color="fg.muted">
          {t('trading.dialogs.chartClose.message.allEntries', { count: entriesToClose, symbol: trade.symbol })}
        </Text>
      )}
    </Stack>
  );
};
