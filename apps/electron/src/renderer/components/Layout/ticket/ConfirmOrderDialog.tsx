import { Box, Flex, Text, VStack, type TextProps } from '@chakra-ui/react';
import { calculateBreakevenPrice } from '@marketmind/utils';
import { ConfirmationDialog } from '@renderer/components/ui';
import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { formatChartPrice } from '@renderer/utils/formatters';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { liquidationOf } from './ticketFigures';
import { toPositionSide, type DisplayedOrderType, type OrderSide, type PendingOrder } from './ticketOrder';
import type { TicketOrder } from './useTicketOrder';

interface OrderLineProps extends Pick<TextProps, 'color' | 'fontWeight'> {
  label: string;
  children: ReactNode;
}

const OrderLine = ({ label, children, ...value }: OrderLineProps): ReactElement => (
  <Flex justify="space-between">
    <Text color="fg.muted">{label}</Text>
    <Text {...value}>{children}</Text>
  </Flex>
);

interface OrderDetailsProps {
  symbol: string;
  order: PendingOrder;
  profile: TicketAssetProfile;
  terms: Pick<TicketOrder, 'leverage' | 'brackets' | 'takerFee' | 'estimatedFeeLabel'>;
  sideLabels: Record<OrderSide, string>;
  orderTypeLabels: Record<DisplayedOrderType, string>;
}

const ProtectionLines = ({ order: { stopLoss, takeProfit, protectionMode } }: { order: PendingOrder }): ReactElement => {
  const { t } = useTranslation();
  return (
    <>
      {stopLoss && <OrderLine label={t('chart.quickTrade.stopLoss')} color="trading.loss">{formatChartPrice(parseFloat(stopLoss))}</OrderLine>}
      {takeProfit && <OrderLine label={t('chart.quickTrade.takeProfit')} color="trading.profit">{formatChartPrice(parseFloat(takeProfit))}</OrderLine>}
      {stopLoss && takeProfit && (
        <OrderLine label={t('chart.quickTrade.protection')} fontWeight="medium">
          {protectionMode === 'INDEPENDENT' ? t('chart.quickTrade.protectionIndependent') : t('chart.quickTrade.protectionOco')}
        </OrderLine>
      )}
    </>
  );
};

const CostLines = ({ order, profile, terms }: Pick<OrderDetailsProps, 'order' | 'profile' | 'terms'>): ReactElement => {
  const { t } = useTranslation();
  const { leverage, brackets, takerFee, estimatedFeeLabel } = terms;
  const { side, price } = order;
  const quantity = parseFloat(order.quantity);
  const total = quantity * price;
  const liquidationPrice = liquidationOf({ isFutures: profile.isFutures, side, price, quantity, leverage, brackets });

  return (
    <>
      <OrderLine label={t('chart.quickTrade.totalValue')} fontWeight="bold">{formatChartPrice(total)} {profile.quoteCurrency}</OrderLine>
      {profile.isFutures && (
        <OrderLine label={t('chart.quickTrade.margin')}>{formatChartPrice(total / leverage)} {profile.quoteCurrency}</OrderLine>
      )}
      {liquidationPrice > 0 && (
        <OrderLine label={t('chart.quickTrade.liquidation')} color="trading.loss">{formatChartPrice(liquidationPrice)}</OrderLine>
      )}
      <OrderLine label={t('chart.quickTrade.estimatedFee')}>{estimatedFeeLabel}</OrderLine>
      {order.effect === 'OPEN' && (
        <OrderLine label={t('chart.quickTrade.breakeven')}>
          {formatChartPrice(calculateBreakevenPrice({ entryPrice: price, side: toPositionSide(side), takerRate: takerFee }))}
        </OrderLine>
      )}
    </>
  );
};

const OrderDetails = ({ symbol, order, profile, terms, sideLabels, orderTypeLabels }: OrderDetailsProps): ReactElement => {
  const { t } = useTranslation();
  const { side, effect } = order;

  return (
    <VStack align="stretch" gap={2} fontSize="sm" w="100%">
      <OrderLine label={t('common.symbol')} fontWeight="bold">{symbol}</OrderLine>
      <OrderLine label={t('common.side')} fontWeight="bold" color={side === 'BUY' ? 'trading.long' : 'trading.short'}>
        {profile.isFutures ? toPositionSide(side) : sideLabels[side]}
      </OrderLine>
      <OrderLine label={t('chart.quickTrade.orderType')} fontWeight="medium">{orderTypeLabels[order.displayedType]}</OrderLine>
      <OrderLine label={t('common.price')}>{formatChartPrice(order.price)}</OrderLine>
      <OrderLine label={t('common.quantity')}>{order.quantity}</OrderLine>
      {effect !== 'OPEN' && (
        <OrderLine label={t('chart.quickTrade.effect')} fontWeight="medium">{t(`chart.quickTrade.effectLabel.${effect}`)}</OrderLine>
      )}
      <ProtectionLines order={order} />
      {effect !== 'OPEN' && (
        <Text fontSize="xs" color="fg.muted">{t('chart.quickTrade.reduceNote')}</Text>
      )}
      {profile.isFutures && (
        <OrderLine label={t('futures.leverage')} color="orange.fg" fontWeight="bold">{terms.leverage}x</OrderLine>
      )}
      <Box h="1px" bg="border" />
      <CostLines order={order} profile={profile} terms={terms} />
    </VStack>
  );
};

interface ConfirmOrderDialogProps extends OrderDetailsProps {
  isSending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmOrderDialog = ({ isSending, onConfirm, onClose, ...details }: ConfirmOrderDialogProps): ReactElement => {
  const { t } = useTranslation();
  const isBuy = details.order.side === 'BUY';

  return (
    <ConfirmationDialog
      isOpen
      onClose={onClose}
      onConfirm={onConfirm}
      title={t('chart.quickTrade.confirmOrder')}
      confirmLabel={isBuy ? t('chart.quickTrade.confirmBuy') : t('chart.quickTrade.confirmSell')}
      colorPalette={isBuy ? 'green' : 'red'}
      isLoading={isSending}
      description={<OrderDetails {...details} />}
    />
  );
};
