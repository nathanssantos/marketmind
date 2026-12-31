import { Flex, Group, Stack } from '@chakra-ui/react';
import { Button, Callout, EmptyState, IconButton, Select } from '@renderer/components/ui';
import { Field as ChakraField } from '@chakra-ui/react/field';
import type { WalletCurrency } from '@marketmind/types';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useBackendTrading } from '@renderer/hooks/useBackendTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useOrdersFilters } from '@renderer/hooks/useOrdersFilters';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { useUIStore, type OrdersFilterOption, type OrdersSortOption } from '@renderer/store/uiStore';
import { getOrderId } from '@marketmind/utils';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { BsGrid, BsTable } from 'react-icons/bs';
import { useShallow } from 'zustand/react/shallow';
import { CloseTradeDialog } from './CloseTradeDialog';
import { OrderCard } from './OrderCard';
import { listOrders } from './orderHelpers';
import { OrdersTableContent } from './OrdersTableContent';
import { useOrderRowActions } from './useOrderRowActions';

const OrdersListComponent = () => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('OrdersList');
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();

  const { activeWallet: rawActiveWallet, wallets: backendWallets } = useActiveWallet();
  const activeWalletId = rawActiveWallet?.id;
  const {
    orders: backendOrdersData,
    tradeExecutions,
    cancelOrder: cancelBackendOrder,
    closeExecution,
  } = useBackendTrading(activeWalletId ?? '', undefined, 'FUTURES', { skipPrices: true });

  const orders = useMemo(() => listOrders(backendOrdersData, tradeExecutions), [backendOrdersData, tradeExecutions]);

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

  const { cancelOrder, requestClose, closeDialog } = useOrderRowActions({
    orders,
    tradeExecutions,
    wallet: rawActiveWallet,
    sendCancel: cancelBackendOrder,
    sendClose: closeExecution,
  });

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
              onCancel={cancelOrder}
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
                  onCancel={cancelOrder}
                  onClose={requestClose}
                  onNavigateToSymbol={globalActions?.navigateToSymbol}
                />
              ))}
            </Stack>
          )}
        </>
      )}
      <CloseTradeDialog {...closeDialog} />
    </Stack>
  );
};

export const OrdersList = memo(OrdersListComponent);
