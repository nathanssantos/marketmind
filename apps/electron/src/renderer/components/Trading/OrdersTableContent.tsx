import { Text } from '@chakra-ui/react';
import type { Order, WalletCurrency } from '@marketmind/types';
import { Badge, TooltipWrapper } from '@renderer/components/ui';
import { usePricesForSymbols } from '@renderer/store/priceStore';
import { useUIStore } from '@renderer/store/uiStore';
import { formatSignedAmount } from '@renderer/utils/currencyFormatter';
import { getOrderId, getOrderPrice, getOrderQuantity, isOrderLong } from '@marketmind/utils';
import { memo, useCallback, useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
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
  isClosedTrade,
  resultOfTrade,
} from './orderHelpers';
import { AutoTradeIcon, MarketTypeBadge, SetupBadge, SideBadge } from './TradeBadges';
import { RowSymbol, type NavigateToSymbol } from './TradeSymbol';
import { TradingTable, TradingTableCell, TradingTableRow, type TradingTableColumn } from './TradingTable';
import { directionAfterClick, sortRows, type RowComparators } from './tradingTableSort';

export interface OrdersTableContentProps extends OrderActions {
  orders: Order[];
  currency: WalletCurrency;
  onNavigateToSymbol?: NavigateToSymbol;
}

type PriceOf = (order: Order) => number | undefined;

const FEE_DECIMALS = 4;

const amountOf = (value: string | undefined): number => (value ? parseFloat(value) : 0);

const comparatorsWith = (priceOf: PriceOf): RowComparators<Order> => ({
  symbol: (a, b) => a.symbol.localeCompare(b.symbol),
  pnl: (a, b) => amountOf(a.pnl) - amountOf(b.pnl),
  side: (a, b) => Number(isOrderLong(a)) - Number(isOrderLong(b)),
  status: (a, b) => a.status.localeCompare(b.status),
  type: (a, b) => (a.marketType ?? '').localeCompare(b.marketType ?? ''),
  setup: (a, b) => (a.setupType ?? '').localeCompare(b.setupType ?? ''),
  createdAt: (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  filledAt: (a, b) => (filledAtOf(a) ?? 0) - (filledAtOf(b) ?? 0),
  closedAt: (a, b) => (a.closedAt?.getTime() ?? 0) - (b.closedAt?.getTime() ?? 0),
  quantity: (a, b) => getOrderQuantity(a) - getOrderQuantity(b),
  entryPrice: (a, b) => getOrderPrice(a) - getOrderPrice(b),
  currentPrice: (a, b) => (priceOf(a) ?? 0) - (priceOf(b) ?? 0),
  stopLoss: (a, b) => (a.stopLoss ?? 0) - (b.stopLoss ?? 0),
  takeProfit: (a, b) => (a.takeProfit ?? 0) - (b.takeProfit ?? 0),
  fees: (a, b) => amountOf(a.totalFees) - amountOf(b.totalFees),
});

const ResultCell = ({ order }: { order: Order }): ReactElement => {
  const { t } = useTranslation();
  const result = resultOfTrade(order);
  if (!result) return <>-</>;

  const breakdown = [
    `${t('trading.orders.grossPnl')}: ${formatSignedAmount(result.gross)}`,
    `${t('trading.orders.fees')}: ${formatSignedAmount(result.fees)}`,
    `${t('trading.orders.funding')}: ${formatSignedAmount(result.funding)}`,
    `${t('trading.orders.pnl')}: ${formatSignedAmount(result.net)}`,
  ].join('\n');

  return (
    <TooltipWrapper showArrow placement="left" label={breakdown}>
      <Text fontWeight="medium" color={result.net >= 0 ? 'trading.profit' : 'trading.loss'} cursor="help">
        {formatResult(order)}
      </Text>
    </TooltipWrapper>
  );
};

const QuantityCell = ({ order }: { order: Order }): ReactElement => (
  order.status === 'PARTIALLY_FILLED'
    ? <Text>{formatQuantity(parseFloat(order.executedQty))}/{formatQuantity(parseFloat(order.origQty))}</Text>
    : <>{formatQuantity(getOrderQuantity(order))}</>
);

const FeesCell = ({ order }: { order: Order }): ReactElement => {
  const fees = amountOf(order.totalFees);
  return fees > 0
    ? <Text color="fg.muted" fontFamily="mono">{fees.toFixed(FEE_DECIMALS)}</Text>
    : <Text color="fg.muted">—</Text>;
};

interface OrderRowProps extends OrderActions {
  order: Order;
  currentPrice: number | undefined;
  currency: WalletCurrency;
  onNavigateToSymbol?: NavigateToSymbol;
}

const OrderRow = ({ order, currentPrice, currency, onCancel, onClose, onNavigateToSymbol }: OrderRowProps): ReactElement => {
  const { t } = useTranslation();
  const isLong = isOrderLong(order);

  return (
    <TradingTableRow>
      <TradingTableCell sticky>
        <RowSymbol
          symbol={order.symbol}
          marketType={order.marketType}
          side={isLong ? 'long' : 'short'}
          onNavigateToSymbol={onNavigateToSymbol}
        />
      </TradingTableCell>
      <TradingTableCell textAlign="right"><ResultCell order={order} /></TradingTableCell>
      <TradingTableCell><SideBadge isLong={isLong} /></TradingTableCell>
      <TradingTableCell>
        <Badge colorPalette={getStatusColor(order.status)} size="xs">
          {t(`trading.orders.${getStatusTranslationKey(order.status)}`)}
        </Badge>
      </TradingTableCell>
      <TradingTableCell>
        {order.setupType ? (
          <SetupBadge
            label={t(`setups.${order.setupType}`, { defaultValue: order.setupType })}
            autoTrade={autoTradeOf(order)}
          />
        ) : '-'}
      </TradingTableCell>
      <TradingTableCell><MarketTypeBadge marketType={order.marketType} /></TradingTableCell>
      <TradingTableCell>{formatDate(order.createdAt)}</TradingTableCell>
      <TradingTableCell>{formatDate(filledAtOf(order))}</TradingTableCell>
      <TradingTableCell>{formatDate(order.closedAt)}</TradingTableCell>
      <TradingTableCell textAlign="right"><QuantityCell order={order} /></TradingTableCell>
      <TradingTableCell textAlign="right">{formatPrice(getOrderPrice(order), currency)}</TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text color="blue.fg">{formatPrice(currentPrice, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text color="trading.loss">{formatPrice(order.stopLoss, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text color="trading.profit">{formatPrice(order.takeProfit, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right"><FeesCell order={order} /></TradingTableCell>
      <TradingTableCell>{order.isAutoTrade && <AutoTradeIcon />}</TradingTableCell>
      <TradingTableCell textAlign="center">
        <OrderActionsMenu order={order} shownIn="row" onCancel={onCancel} onClose={onClose} />
      </TradingTableCell>
    </TradingTableRow>
  );
};

export const OrdersTableContent = memo(({ orders, currency, onCancel, onClose, onNavigateToSymbol }: OrdersTableContentProps) => {
  const { t } = useTranslation();
  const { sortKey, sortDirection, setOrdersTableSort } = useUIStore(useShallow((s) => ({
    sortKey: s.ordersTableSortKey,
    sortDirection: s.ordersTableSortDirection,
    setOrdersTableSort: s.setOrdersTableSort,
  })));
  const orderSymbols = useMemo(() => [...new Set(orders.map((o) => o.symbol))], [orders]);
  const centralizedPrices = usePricesForSymbols(orderSymbols);

  const handleSort = (key: string): void =>
    setOrdersTableSort(key, directionAfterClick(key, { key: sortKey, direction: sortDirection }));

  const priceOf = useCallback<PriceOf>((order) => {
    const livePrice = centralizedPrices[order.symbol] ?? order.currentPrice;
    return isClosedTrade(order) ? (order.exitPrice ?? livePrice) : livePrice;
  }, [centralizedPrices]);

  const sortedOrders = useMemo(
    () => sortRows(orders, comparatorsWith(priceOf), { key: sortKey, direction: sortDirection }),
    [orders, sortKey, sortDirection, priceOf],
  );

  const columns: TradingTableColumn[] = [
    { key: 'symbol', header: t('trading.orders.symbol'), sticky: true },
    { key: 'pnl', header: t('trading.orders.pnl'), textAlign: 'right' },
    { key: 'side', header: t('trading.orders.side') },
    { key: 'status', header: t('trading.orders.status') },
    { key: 'setup', header: t('trading.orders.setup') },
    { key: 'type', header: t('trading.orders.type') },
    { key: 'createdAt', header: t('trading.orders.createdAt') },
    { key: 'filledAt', header: t('trading.orders.filledAt') },
    { key: 'closedAt', header: t('trading.orders.closedAt') },
    { key: 'quantity', header: t('trading.orders.quantity'), textAlign: 'right' },
    { key: 'entryPrice', header: t('trading.orders.entryPrice'), textAlign: 'right' },
    { key: 'currentPrice', header: t('trading.orders.currentPrice'), textAlign: 'right' },
    { key: 'stopLoss', header: t('trading.orders.stopLoss'), textAlign: 'right' },
    { key: 'takeProfit', header: t('trading.orders.takeProfit'), textAlign: 'right' },
    { key: 'fees', header: t('trading.orders.fees'), textAlign: 'right' },
    { key: 'auto', header: '', sortable: false },
    { key: 'actions', header: t('trading.orders.actions'), textAlign: 'center', sortable: false },
  ];

  return (
    <TradingTable columns={columns} minW="1400px" sortKey={sortKey} sortDirection={sortDirection} onSort={handleSort}>
      {sortedOrders.map((order) => (
        <OrderRow
          key={getOrderId(order)}
          order={order}
          currentPrice={priceOf(order)}
          currency={currency}
          onCancel={onCancel}
          onClose={onClose}
          onNavigateToSymbol={onNavigateToSymbol}
        />
      ))}
    </TradingTable>
  );
});

OrdersTableContent.displayName = 'OrdersTableContent';
