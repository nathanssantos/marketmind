import { Stack } from '@chakra-ui/react';
import { getOrderId } from '@marketmind/utils';
import { EmptyState } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { OrderCard } from './OrderCard';
import { OrdersTableContent, type OrdersTableContentProps } from './OrdersTableContent';
import type { ViewMode } from './ViewModeToggle';

interface OrdersViewProps extends OrdersTableContentProps {
  viewMode: ViewMode;
  emptyTitle: string;
}

export const OrdersView = ({ viewMode, emptyTitle, ...table }: OrdersViewProps): ReactElement => {
  const { orders, ...card } = table;
  if (orders.length === 0) return <EmptyState size="sm" title={emptyTitle} />;
  if (viewMode === 'table') return <OrdersTableContent {...table} />;

  return (
    <Stack gap={2}>
      {orders.map((order) => (
        <OrderCard key={getOrderId(order)} order={order} {...card} />
      ))}
    </Stack>
  );
};
