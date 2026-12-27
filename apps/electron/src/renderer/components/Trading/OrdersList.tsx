import { Flex, Group, Stack } from '@chakra-ui/react';
import { Button, Callout, ConfirmationDialog, EmptyState, IconButton, Select } from '@renderer/components/ui';
import { Field as ChakraField } from '@chakra-ui/react/field';
import type { Order, OrderStatus, OrderType, TimeInForce, WalletCurrency } from '@marketmind/types';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useBackendTrading } from '@renderer/hooks/useBackendTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useOrdersFilters } from '@renderer/hooks/useOrdersFilters';
import { cancelFailureReason } from '@renderer/utils/cancelFailureReason';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { useUIStore, type OrdersFilterOption, type OrdersSortOption } from '@renderer/store/uiStore';
import { getOrderId } from '@shared/utils';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@renderer/hooks/useToast';
import { BsGrid, BsTable } from 'react-icons/bs';
import { useShallow } from 'zustand/react/shallow';
import { entriesClosedTogether } from './entriesClosedTogether';
import { isEntryFeeInQuoteAsset } from './entryFeeInQuoteAsset';
import { OrderCard } from './OrderCard';
import { OrdersTableContent } from './OrdersTableContent';

const OrdersListComponent = () => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('OrdersList');
  const { t } = useTranslation();
  const { success: toastSuccess, error: toastError } = useToast();
  const globalActions = useGlobalActionsOptional();

  const { activeWallet: rawActiveWallet, wallets: backendWallets } = useActiveWallet();
  const activeWalletId = rawActiveWallet?.id;
  const {
    orders: backendOrdersData,
    tradeExecutions,
    cancelOrder: cancelBackendOrder,
    closeExecution,
    cancelExecution,
  } = useBackendTrading(activeWalletId ?? '', undefined, 'FUTURES', { skipPrices: true });

  const orders: Order[] = useMemo(() => {
    const ordersFromApi = backendOrdersData.map((o): Order => ({
      symbol: o.symbol,
      orderId: o.orderId,
      orderListId: '0',
      clientOrderId: '',
      price: o.price ?? '0',
      origQty: o.origQty ?? '0',
      executedQty: o.executedQty ?? '0',
      cummulativeQuoteQty: '0',
      status: (o.status || 'NEW') as OrderStatus,
      timeInForce: (o.timeInForce ?? 'GTC') as TimeInForce,
      type: (o.type || 'LIMIT') as OrderType,
      side: o.side,
      time: typeof o.time === 'number' ? o.time : Date.now(),
      updateTime: typeof o.updateTime === 'number' ? o.updateTime : Date.now(),
      isWorking: o.status === 'NEW' || o.status === 'PARTIALLY_FILLED',
      origQuoteOrderQty: '0',
      id: o.orderId,
      walletId: o.walletId,
      orderDirection: o.side === 'BUY' ? ('long' as const) : ('short' as const),
      entryPrice: parseFloat(o.price ?? '0'),
      quantity: parseFloat(o.origQty ?? '0'),
      createdAt: new Date(o.createdAt),
      marketType: o.marketType ?? 'FUTURES',
    }));

    const ordersFromExecutions = tradeExecutions.map((e): Order => ({
      symbol: e.symbol,
      orderId: '0',
      orderListId: '0',
      clientOrderId: e.id,
      price: e.entryPrice,
      origQty: e.quantity,
      executedQty: e.quantity,
      cummulativeQuoteQty: '0',
      status: e.status === 'open' ? 'FILLED' : e.status === 'closed' ? 'FILLED' : 'CANCELED',
      timeInForce: 'GTC',
      type: 'MARKET',
      side: e.side === 'LONG' ? 'BUY' : 'SELL',
      time: new Date(e.openedAt).getTime(),
      updateTime: new Date(e.openedAt).getTime(),
      isWorking: e.status === 'open',
      origQuoteOrderQty: '0',
      id: e.id,
      walletId: e.walletId,
      orderDirection: e.side === 'LONG' ? ('long' as const) : ('short' as const),
      entryPrice: parseFloat(e.entryPrice),
      quantity: parseFloat(e.quantity),
      createdAt: new Date(e.createdAt),
      stopLoss: e.stopLoss ? parseFloat(e.stopLoss) : undefined,
      takeProfit: e.takeProfit ? parseFloat(e.takeProfit) : undefined,
      pnl: e.pnl ?? undefined,
      pnlPercent: e.pnlPercent ?? undefined,
      // Surface the actual exit price so the table can show what the
      // position closed at — without it the "Current Price" column
      // displays the live ticker for every closed trade, making the
      // displayed P&L look mismatched against the prices on screen.
      exitPrice: e.exitPrice ? parseFloat(e.exitPrice) : undefined,
      // Surface entry/exit fees so OrderCard can break them out.
      // Important for the user to see what was actually paid in fees,
      // since on small wins/losses fees can dominate the net P&L.
      entryFee: isEntryFeeInQuoteAsset(e) ? (e.entryFee ?? undefined) : undefined,
      exitFee: e.exitFee ?? undefined,
      totalFees: e.fees ?? undefined,
      closedAt: e.closedAt ? new Date(e.closedAt) : undefined,
      setupType: e.setupType ?? undefined,
      marketType: e.marketType ?? 'FUTURES',

      isAutoTrade: !!e.setupType,
    }));

    return [...ordersFromApi, ...ordersFromExecutions];
  }, [backendOrdersData, tradeExecutions]);

  const wallets = backendWallets.map((w) => ({
    id: w.id,
    name: w.name,
    balance: parseFloat(w.currentBalance ?? '0'),
    initialBalance: parseFloat(w.initialBalance ?? '0'),
    currency: (w.currency ?? 'USDT') as WalletCurrency,
    createdAt: new Date(w.createdAt),
    performance: [],
    makerCommission: 0,
    takerCommission: 0,
    buyerCommission: 0,
    sellerCommission: 0,
    commissionRates: { maker: '0', taker: '0', buyer: '0', seller: '0' },
    canTrade: true,
    canWithdraw: true,
    canDeposit: true,
    brokered: false,
    requireSelfTradePrevention: false,
    preventSor: false,
    updateTime: Date.now(),
    accountType: 'SPOT' as const,
    balances: [],
    permissions: ['SPOT'],
  }));

  const cancelOrder = useCallback(async (id: string) => {
    const order = orders.find(o => o.id === id);
    if (!order || !activeWalletId) return;
    try {
      if (order.isAutoTrade) {
        await cancelExecution(id);
      } else {
        await cancelBackendOrder({
          walletId: activeWalletId,
          symbol: order.symbol,
          orderId: order.orderId || '0',
        });
      }
      toastSuccess(t('trading.order.cancelSuccess'));
    } catch (error) {
      toastError(t('trading.order.cancelFailed'), cancelFailureReason(error, t));
    }
  }, [orders, activeWalletId, cancelExecution, cancelBackendOrder, toastSuccess, toastError, t]);

  const closeOrder = useCallback(async (id: string, price: number) => {
    const order = orders.find(o => o.id === id);
    if (!order?.isAutoTrade) return;
    try {
      await closeExecution(id, price.toString());
    } catch (error) {
      toastError(t('trading.order.closeFailed'), error instanceof Error ? error.message : undefined);
    }
  }, [orders, closeExecution, toastError, t]);

  const [closeRequest, setCloseRequest] = useState<{ id: string; symbol: string; price: number } | null>(null);
  const entriesInRequest = entriesClosedTogether(tradeExecutions, closeRequest?.id ?? null, rawActiveWallet).length;

  const requestClose = (id: string, price: number): void => {
    const entries = entriesClosedTogether(tradeExecutions, id, rawActiveWallet);
    if (entries.length > 1) {
      setCloseRequest({ id, symbol: entries[0]!.symbol, price });
      return;
    }
    void closeOrder(id, price);
  };

  const confirmClose = (): void => {
    if (!closeRequest) return;
    setCloseRequest(null);
    void closeOrder(closeRequest.id, closeRequest.price);
  };

  const {
    filterStatus,
    setFilterStatus,
    sortBy,
    setSortBy,
    viewMode,
    setViewMode,
    setOrdersDialogOpen,
  } = useUIStore(useShallow((s) => ({
    filterStatus: s.ordersFilterStatus,
    setFilterStatus: s.setOrdersFilterStatus,
    sortBy: s.ordersSortBy,
    setSortBy: s.setOrdersSortBy,
    viewMode: s.ordersViewMode,
    setViewMode: s.setOrdersViewMode,
    setOrdersDialogOpen: s.setOrdersDialogOpen,
  })));

  const activeWallet = wallets.find((w) => w.id === activeWalletId);
  const walletOrders = activeWallet
    ? orders.filter((o) => o.walletId === activeWallet.id)
    : [];

  const filteredOrders = useOrdersFilters(walletOrders, filterStatus, sortBy);

  return (
    <Stack gap={2}>

      {!activeWallet ? (
        <Callout tone="warning" compact>
          {t('trading.orders.noWallet')}
        </Callout>
      ) : (
        <>
          <Flex gap={2} align="center">
            <ChakraField.Root flex={1}>
              <Select
                size="xs"
                value={filterStatus}
                onChange={(value) => setFilterStatus(value as OrdersFilterOption)}
                options={[
                  { value: 'all', label: t('trading.orders.allStatuses') },
                  { value: 'pending', label: t('trading.orders.statusPending') },
                  { value: 'active', label: t('trading.orders.statusActive') },
                  { value: 'filled', label: t('trading.orders.statusFilled') },
                  { value: 'closed', label: t('trading.orders.statusClosed') },
                  { value: 'cancelled', label: t('trading.orders.statusCancelled') },
                  { value: 'expired', label: t('trading.orders.statusExpired') },
                ]}
                usePortal
              />
            </ChakraField.Root>

            {viewMode === 'cards' && (
              <ChakraField.Root flex={1}>
                <Select
                  size="xs"
                  value={sortBy}
                  onChange={(value) => setSortBy(value as OrdersSortOption)}
                  options={[
                    { value: 'newest', label: t('trading.orders.sortNewest') },
                    { value: 'oldest', label: t('trading.orders.sortOldest') },
                    { value: 'symbol-asc', label: t('trading.orders.sortSymbolAsc') },
                    { value: 'symbol-desc', label: t('trading.orders.sortSymbolDesc') },
                    { value: 'quantity-desc', label: t('trading.orders.sortQuantityDesc') },
                    { value: 'quantity-asc', label: t('trading.orders.sortQuantityAsc') },
                    { value: 'pnl-desc', label: t('trading.orders.sortPnlDesc') },
                    { value: 'pnl-asc', label: t('trading.orders.sortPnlAsc') },
                    { value: 'price-desc', label: t('trading.orders.sortPriceDesc') },
                    { value: 'price-asc', label: t('trading.orders.sortPriceAsc') },
                  ]}
                  usePortal
                />
              </ChakraField.Root>
            )}

            <Group attached>
              <IconButton
                aria-label={t('trading.viewMode.cards')}
                size="2xs"
                variant={viewMode === 'cards' ? 'solid' : 'outline'}
                onClick={() => setViewMode('cards')}
              >
                <BsGrid />
              </IconButton>
              <IconButton
                aria-label={t('trading.viewMode.table')}
                size="2xs"
                variant={viewMode === 'table' ? 'solid' : 'outline'}
                onClick={() => setViewMode('table')}
              >
                <BsTable />
              </IconButton>
            </Group>

            <Button size="2xs" variant="outline" onClick={() => setOrdersDialogOpen(true)}>
              {t('trading.orders.viewAll')}
            </Button>
          </Flex>

          {filteredOrders.length === 0 ? (
            <EmptyState size="sm" title={t('trading.orders.empty')} />
          ) : viewMode === 'table' ? (
            <OrdersTableContent
              orders={filteredOrders}
              currency={activeWallet.currency}
              onCancel={(id) => { void cancelOrder(id); }}
              onClose={requestClose}
              onNavigateToSymbol={globalActions?.navigateToSymbol}
            />
          ) : (
            <Stack gap={2}>
              {filteredOrders.map((order) => (
                <OrderCard
                  key={getOrderId(order)}
                  order={order}
                  currency={activeWallet.currency}
                  onCancel={(id) => { void cancelOrder(id); }}
                  onClose={requestClose}
                  onNavigateToSymbol={globalActions?.navigateToSymbol}
                />
              ))}
            </Stack>
          )}
        </>
      )}
      <ConfirmationDialog
        isOpen={!!closeRequest}
        onClose={() => setCloseRequest(null)}
        onConfirm={confirmClose}
        title={t('trading.dialogs.chartClose.title')}
        description={closeRequest && entriesInRequest > 1
          ? t('trading.dialogs.chartClose.allEntries', { count: entriesInRequest, symbol: closeRequest.symbol })
          : undefined}
        confirmLabel={t('trading.dialogs.chartClose.submit')}
        isDestructive
      />
    </Stack>
  );
};

export const OrdersList = memo(OrdersListComponent);
