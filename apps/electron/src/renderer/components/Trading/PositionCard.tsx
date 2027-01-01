import { Flex, Stack, Text } from '@chakra-ui/react';
import { TradingSideCard } from '@renderer/components/ui';
import { formatCurrencyAmount } from '@renderer/utils/currencyFormatter';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate } from './orderHelpers';
import { autoTradeOfPosition, formatPositionPnl, formatPositionQuantity } from './positionFormat';
import type { PortfolioPosition } from './portfolioTypes';
import { AutoTradeBadge, EntriesBadge, FuturesBadge, LeverageBadge, SetupBadge, SideBadge } from './TradeBadges';
import { CardSymbol, type NavigateToSymbol } from './TradeSymbol';
import { ValueRow } from './ValueRow';

interface PositionCardProps {
  position: PortfolioPosition;
  currency: string;
  onNavigateToSymbol?: NavigateToSymbol;
}

export const PositionCard = memo(({ position, currency, onNavigateToSymbol }: PositionCardProps) => {
  const { t } = useTranslation();

  return (
    <TradingSideCard side={position.side}>
      <Stack gap={1.5} mb={2}>
        <Flex justify="space-between" align="center">
          <CardSymbol symbol={position.symbol} marketType={position.marketType} onNavigateToSymbol={onNavigateToSymbol} />
          <Text fontSize="xs" color="fg.muted">{formatDate(position.openedAt)}</Text>
        </Flex>
        <Flex gap={2} align="center" flexWrap="wrap">
          <SideBadge isLong={position.side === 'LONG'} />
          <EntriesBadge count={position.count} />
          {position.isAutoTrade && <AutoTradeBadge />}
          {position.marketType === 'FUTURES' && <FuturesBadge />}
          <LeverageBadge leverage={position.leverage} />
          {position.setupType && <SetupBadge label={position.setupType} autoTrade={autoTradeOfPosition(position)} />}
        </Flex>
      </Stack>

      <Stack gap={1} fontSize="xs">
        <ValueRow label={t('trading.portfolio.quantity')}>
          <Text fontWeight="medium">{formatPositionQuantity(position.quantity)}</Text>
        </ValueRow>
        <ValueRow label={t('trading.portfolio.avgPrice')} usdtValue={position.avgPrice}>
          <Text>{formatCurrencyAmount(position.avgPrice, currency)}</Text>
        </ValueRow>
        <ValueRow label={t('trading.portfolio.currentPrice')} usdtValue={position.currentPrice}>
          <Text fontWeight="medium">{formatCurrencyAmount(position.currentPrice, currency)}</Text>
        </ValueRow>
        {position.stopLoss && (
          <ValueRow label={t('trading.orders.stopLoss')} usdtValue={position.stopLoss}>
            <Text color="trading.loss">{formatCurrencyAmount(position.stopLoss, currency)}</Text>
          </ValueRow>
        )}
        {position.takeProfit && (
          <ValueRow label={t('trading.orders.takeProfit')} usdtValue={position.takeProfit}>
            <Text color="trading.profit">{formatCurrencyAmount(position.takeProfit, currency)}</Text>
          </ValueRow>
        )}
        <ValueRow label={t('trading.portfolio.pnl')} usdtValue={position.pnl}>
          <Text fontWeight="medium" color={position.pnl >= 0 ? 'trading.profit' : 'trading.loss'}>
            {formatPositionPnl(position)}
          </Text>
        </ValueRow>
      </Stack>
    </TradingSideCard>
  );
});

PositionCard.displayName = 'PositionCard';
