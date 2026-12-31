import { Flex, Stack } from '@chakra-ui/react';
import { Button, Callout, Select } from '@renderer/components/ui';
import { Field as ChakraField } from '@chakra-ui/react/field';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useBackendTrading } from '@renderer/hooks/useBackendTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useOrdersFilters } from '@renderer/hooks/useOrdersFilters';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { walletCurrencyOf } from '@renderer/utils/walletAmounts';
import { useUIStore, type OrdersSortOption } from '@renderer/store/uiStore';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { CloseTradeDialog } from './CloseTradeDialog';
import { listOrders } from './orderHelpers';
import { OrdersStatusSelect } from './OrdersStatusSelect';
import { OrdersView } from './OrdersView';
import { useOrderRowActions } from './useOrderRowActions';
import { ViewModeToggle } from './ViewModeToggle';

const OrdersListComponent = () => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('OrdersList');
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();

  const { activeWallet } = useActiveWallet();
  const activeWalletId = activeWallet?.id;
  const {
    orders: storedOrders,
    tradeExecutions,
    cancelOrder: sendCancel,
    closeExecution: sendClose,
  } = useBackendTrading(activeWalletId ?? '');

  const orders = useMemo(() => listOrders(storedOrders, tradeExecutions), [storedOrders, tradeExecutions]);
  const { cancelOrder, requestClose, closeDialog } = useOrderRowActions({
    orders,
    tradeExecutions,
    wallet: activeWallet,
    sendCancel,
    sendClose,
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

  const walletOrders = useMemo(() => orders.filter((o) => o.walletId === activeWalletId), [orders, activeWalletId]);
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
              <OrdersStatusSelect value={filterStatus} onChange={setFilterStatus} usePortal />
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

            <ViewModeToggle viewMode={viewMode} onChange={setViewMode} />

            <Button size="2xs" variant="outline" onClick={() => setOrdersDialogOpen(true)}>
              {t('trading.orders.viewAll')}
            </Button>
          </Flex>

          <OrdersView
            orders={filteredOrders}
            currency={walletCurrencyOf(activeWallet)}
            viewMode={viewMode}
            emptyTitle={t('trading.orders.empty')}
            onCancel={cancelOrder}
            onClose={requestClose}
            onNavigateToSymbol={globalActions?.navigateToSymbol}
          />
        </>
      )}
      <CloseTradeDialog {...closeDialog} />
    </Stack>
  );
};

export const OrdersList = memo(OrdersListComponent);
