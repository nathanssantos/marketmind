import { DialogShell, IconButton, Input, LoadingSpinner } from '@renderer/components/ui';
import { Box, Flex, Text } from '@chakra-ui/react';
import { Field as ChakraField } from '@chakra-ui/react/field';
import { MM } from '@marketmind/tokens';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendTrading } from '@renderer/hooks/useBackendTrading';
import { filterOrders, sortOrders } from '@renderer/hooks/useOrdersFilters';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { trpc } from '@renderer/utils/trpc';
import { walletCurrencyOf } from '@renderer/utils/walletAmounts';
import { useUIStore, type OrdersFilterOption } from '@renderer/store/uiStore';
import { isOrderActive, isOrderPending } from '@marketmind/utils';
import { memo, useDeferredValue, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';
import { useShallow } from 'zustand/react/shallow';
import { CloseTradeDialog } from './CloseTradeDialog';
import { listOrders } from './orderHelpers';
import { OrdersStatusSelect } from './OrdersStatusSelect';
import { OrdersView } from './OrdersView';
import { useOrderRowActions } from './useOrderRowActions';
import { usePagedRows } from './usePagedRows';
import { ViewModeToggle, type ViewMode } from './ViewModeToggle';

const PAGE_SIZE = 25;
const MAX_ROWS_FETCHED = 500;

const OrderCount = ({ label, count, color }: { label: string; count: number; color?: string }): ReactElement => (
  <Flex gap={MM.spacing.inline.gap}>
    <Text color="fg.muted">{label}</Text>
    <Text fontWeight="medium" color={color}>{count}</Text>
  </Flex>
);

interface PaginationProps {
  page: number;
  totalPages: number;
  onPrevious: () => void;
  onNext: () => void;
}

const Pagination = ({ page, totalPages, onPrevious, onNext }: PaginationProps): ReactElement | null => {
  const { t } = useTranslation();
  if (totalPages <= 1) return null;

  return (
    <Flex justify="center" align="center" gap={3} pt={2}>
      <IconButton size="xs" variant="outline" aria-label={t('common.previous')} disabled={page === 0} onClick={onPrevious}>
        <LuChevronLeft />
      </IconButton>
      <Text fontSize="xs" color="fg.muted">
        {t('trading.orders.page', { page: page + 1, total: totalPages })}
      </Text>
      <IconButton size="xs" variant="outline" aria-label={t('common.next')} disabled={page >= totalPages - 1} onClick={onNext}>
        <LuChevronRight />
      </IconButton>
    </Flex>
  );
};

const OrdersDialogComponent = () => {
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();

  const { isOrdersDialogOpen, setOrdersDialogOpen } = useUIStore(useShallow((s) => ({
    isOrdersDialogOpen: s.isOrdersDialogOpen,
    setOrdersDialogOpen: s.setOrdersDialogOpen,
  })));

  const { activeWallet } = useActiveWallet();
  const activeWalletId = activeWallet?.id ?? '';

  const [searchInput, setSearchInput] = useState('');
  const [filterStatus, setFilterStatus] = useState<OrdersFilterOption>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  const deferredSearch = useDeferredValue(searchInput);
  const listQuery = { walletId: activeWalletId, search: deferredSearch || undefined, limit: MAX_ROWS_FETCHED };
  const listOptions = { enabled: !!activeWalletId && isOrdersDialogOpen };

  const { data: ordersData, isLoading: isLoadingOrders } = trpc.trading.getOrders.useQuery(listQuery, listOptions);
  const { data: executionsData, isLoading: isLoadingExecutions } = trpc.trading.getTradeExecutions.useQuery(listQuery, listOptions);

  const orders = useMemo(
    () => sortOrders(listOrders(ordersData ?? [], executionsData ?? []), 'newest'),
    [ordersData, executionsData],
  );
  const filteredOrders = useMemo(() => filterOrders(orders, filterStatus), [orders, filterStatus]);
  const { pageRows, page, totalPages, showPrevious, showNext } = usePagedRows(filteredOrders, PAGE_SIZE);

  const { cancelOrder: sendCancel, closeExecution: sendClose } = useBackendTrading(isOrdersDialogOpen ? activeWalletId : '');
  const { cancelOrder, requestClose, closeDialog } = useOrderRowActions({
    orders,
    tradeExecutions: executionsData ?? [],
    wallet: activeWallet,
    sendCancel,
    sendClose,
  });

  return (
    <>
      <DialogShell
        isOpen={isOrdersDialogOpen}
        onClose={() => setOrdersDialogOpen(false)}
        size="xl"
        title={t('trading.orders.dialogTitle')}
        hideFooter
      >
        <Box p={MM.spacing.sectionPadding} bg="bg.muted" borderRadius={MM.borderRadius.card}>
          <Flex gap={4} fontSize={MM.font.body.size} flexWrap="wrap">
            <OrderCount label={t('trading.orders.total')} count={orders.length} />
            <OrderCount label={t('trading.orders.active')} count={orders.filter(isOrderActive).length} color="green.fg" />
            <OrderCount label={t('trading.orders.pending')} count={orders.filter(isOrderPending).length} color="orange.fg" />
          </Flex>
        </Box>

        <Flex gap={MM.spacing.inline.gap} align="center" flexWrap="wrap">
          <Input
            size="xs"
            placeholder={t('trading.orders.search')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            maxW="240px"
          />
          <ChakraField.Root minW="140px">
            <OrdersStatusSelect value={filterStatus} onChange={setFilterStatus} />
          </ChakraField.Root>
          <ViewModeToggle size="xs" viewMode={viewMode} onChange={setViewMode} ml="auto" />
        </Flex>

        {isLoadingOrders || isLoadingExecutions ? <LoadingSpinner /> : (
          <OrdersView
            orders={pageRows}
            currency={walletCurrencyOf(activeWallet)}
            viewMode={viewMode}
            emptyTitle={t('trading.orders.noResults')}
            onCancel={cancelOrder}
            onClose={requestClose}
            onNavigateToSymbol={globalActions?.navigateToSymbol}
          />
        )}

        <Pagination page={page} totalPages={totalPages} onPrevious={showPrevious} onNext={showNext} />
      </DialogShell>
      <CloseTradeDialog {...closeDialog} />
    </>
  );
};

export const OrdersDialog = memo(OrdersDialogComponent);
