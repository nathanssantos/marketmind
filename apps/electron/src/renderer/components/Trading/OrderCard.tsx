import { Badge, TradingSideCard } from '@renderer/components/ui';
import { Flex, Stack, Text } from '@chakra-ui/react';
import type { Order, WalletCurrency } from '@marketmind/types';
import { getOrderPrice, getOrderQuantity, isOrderLong } from '@marketmind/utils';
import { formatCurrencyAmount, formatSignedAmount } from '@renderer/utils/currencyFormatter';
import { memo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { OrderActionsMenu, type OrderActions } from './OrderActionsMenu';
import {
  autoTradeOf,
  filledAtOf,
  formatDate,
  formatPrice,
  formatQuantity,
  formatResult,
  getStatusColor,
  getStatusTranslationKey,
} from './orderHelpers';
import { AutoTradeBadge, FuturesBadge, SetupBadge, SideBadge } from './TradeBadges';
import { CardSymbol, type NavigateToSymbol } from './TradeSymbol';
import { ValueRow } from './ValueRow';

export interface OrderCardProps extends OrderActions {
  order: Order;
  currency: WalletCurrency;
  onNavigateToSymbol?: NavigateToSymbol;
}

interface OrderDetailsProps {
  order: Order;
  currency: WalletCurrency;
}

const FEE_DECIMALS = 4;

const FeeRow = ({ label, fee, currency }: { label: string; fee: string | undefined; currency: string }): ReactElement | null => {
  const paid = parseFloat(fee ?? '0');
  return paid > 0 ? (
    <ValueRow label={label}>
      <Text color="fg.muted">{currency} {paid.toFixed(FEE_DECIMALS)}</Text>
    </ValueRow>
  ) : null;
};

const OrderDates = ({ order }: { order: Order }): ReactElement => {
  const { t } = useTranslation();
  const filledAt = filledAtOf(order);

  return (
    <>
      <ValueRow label={t('trading.orders.createdAt')}>
        <Text fontWeight="medium">{formatDate(order.createdAt)}</Text>
      </ValueRow>
      {filledAt && (
        <ValueRow label={t('trading.orders.filledAt')}>
          <Text>{formatDate(filledAt)}</Text>
        </ValueRow>
      )}
      {order.closedAt && (
        <ValueRow label={t('trading.orders.closedAt')}>
          <Text>{formatDate(order.closedAt)}</Text>
        </ValueRow>
      )}
    </>
  );
};

const OrderPrices = ({ order, currency }: OrderDetailsProps): ReactElement => {
  const { t } = useTranslation();
  const entryPrice = getOrderPrice(order);

  return (
    <>
      <ValueRow label={t('trading.orders.entryPrice')} usdtValue={entryPrice}>
        <Text>{formatCurrencyAmount(entryPrice, currency)}</Text>
      </ValueRow>
      {order.exitPrice !== undefined && (
        <ValueRow label={t('trading.orders.exitPrice')} usdtValue={order.exitPrice}>
          <Text>{formatPrice(order.exitPrice, currency)}</Text>
        </ValueRow>
      )}
      {order.currentPrice && (
        <ValueRow label={t('trading.orders.currentPrice')} usdtValue={order.currentPrice}>
          <Text color="blue.fg" fontWeight="medium">{formatCurrencyAmount(order.currentPrice, currency)}</Text>
        </ValueRow>
      )}
      {order.stopLoss && (
        <ValueRow label={t('trading.orders.stopLoss')} usdtValue={order.stopLoss}>
          <Text color="trading.loss">{formatCurrencyAmount(order.stopLoss, currency)}</Text>
        </ValueRow>
      )}
      {order.takeProfit && (
        <ValueRow label={t('trading.orders.takeProfit')} usdtValue={order.takeProfit}>
          <Text color="trading.profit">{formatCurrencyAmount(order.takeProfit, currency)}</Text>
        </ValueRow>
      )}
    </>
  );
};

const OrderResult = ({ order, currency }: OrderDetailsProps): ReactElement => {
  const { t } = useTranslation();
  const funding = parseFloat(order.accumulatedFunding ?? '0');
  const pnl = order.pnl === undefined ? undefined : parseFloat(order.pnl);

  return (
    <>
      <FeeRow label={t('trading.orders.entryFee')} fee={order.entryFee} currency={currency} />
      <FeeRow label={t('trading.orders.exitFee')} fee={order.exitFee} currency={currency} />
      {funding !== 0 && (
        <ValueRow label={t('trading.orders.funding')}>
          <Text color="fg.muted">{currency} {formatSignedAmount(funding)}</Text>
        </ValueRow>
      )}
      {pnl !== undefined && (
        <ValueRow label={t('trading.orders.pnl')} usdtValue={pnl}>
          <Text fontWeight="medium" color={pnl >= 0 ? 'trading.profit' : 'trading.loss'}>{formatResult(order)}</Text>
        </ValueRow>
      )}
    </>
  );
};

export const OrderCard = memo(({ order, currency, onCancel, onClose, onNavigateToSymbol }: OrderCardProps) => {
  const { t } = useTranslation();
  const isLong = isOrderLong(order);

  return (
    <TradingSideCard side={isLong ? 'LONG' : 'SHORT'}>
      <Flex justify="space-between" align="flex-start" mb={2}>
        <Stack gap={1.5}>
          <CardSymbol symbol={order.symbol} marketType={order.marketType} onNavigateToSymbol={onNavigateToSymbol} />
          <Flex gap={2} align="center" flexWrap="wrap">
            <SideBadge isLong={isLong} />
            <Badge colorPalette={getStatusColor(order.status)} size="xs">
              {t(`trading.orders.${getStatusTranslationKey(order.status)}`)}
            </Badge>
            {order.isAutoTrade && <AutoTradeBadge />}
            {order.marketType === 'FUTURES' && <FuturesBadge />}
            {order.setupType && (
              <SetupBadge
                label={t(`setups.${order.setupType}`, { defaultValue: order.setupType })}
                autoTrade={autoTradeOf(order)}
              />
            )}
          </Flex>
        </Stack>
        <OrderActionsMenu order={order} shownIn="card" onCancel={onCancel} onClose={onClose} />
      </Flex>

      <Stack gap={1} fontSize="xs">
        <OrderDates order={order} />
        <ValueRow label={t('trading.orders.quantity')}>
          <Text fontWeight="medium">{formatQuantity(getOrderQuantity(order))}</Text>
        </ValueRow>
        <OrderPrices order={order} currency={currency} />
        <OrderResult order={order} currency={currency} />
      </Stack>
    </TradingSideCard>
  );
});

OrderCard.displayName = 'OrderCard';
