import type { OrderStatus } from '@marketmind/types';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useUIPref } from '../store/preferencesStore';
import { useActiveWallet } from './useActiveWallet';
import { useBackendTrading, type BackendTrading } from './useBackendTrading';
import { useNotification } from './useNotification';
import { useToast } from './useToast';

type ListedOrder = BackendTrading['orders'][number];

const FILLED_STATUSES: ReadonlySet<string> = new Set<OrderStatus>(['FILLED', 'PARTIALLY_FILLED']);
const WAITING_STATUSES: ReadonlySet<string> = new Set<OrderStatus>(['NEW', 'PENDING_NEW']);

export const useOrderNotifications = (): void => {
  const { t } = useTranslation();
  const { success, info, warning } = useToast();
  const { showNotification, isSupported } = useNotification();
  const [orderToastsEnabled] = useUIPref<boolean>('orderToastsEnabled', true);

  const { activeWallet } = useActiveWallet();
  const { orders } = useBackendTrading(activeWallet?.id ?? '');

  const ordersById = useMemo(() => new Map(orders.map((order) => [order.orderId, order])), [orders]);
  const previousOrdersRef = useRef<Map<string, ListedOrder>>(new Map());

  const announce = useCallback(
    (showToast: typeof success, urgency: 'normal' | 'low', { symbol }: ListedOrder, title: string, body: string): void => {
      showToast(title, body, { symbol });
      if (isSupported) void showNotification({ title, body, urgency });
    },
    [isSupported, showNotification],
  );

  const announceStatusChange = useCallback((order: ListedOrder, previousStatus: string): void => {
    const isLong = order.side === 'BUY';
    const sideLabel = isLong ? t('trading.ticket.long') : t('trading.ticket.short');
    const orderLabel = `${order.symbol} ${sideLabel}`;

    if (FILLED_STATUSES.has(order.status) && WAITING_STATUSES.has(previousStatus)) {
      announce(success, 'normal', order, t('trading.notifications.orderFilled.title'), t('trading.notifications.orderFilled.body', {
        type: isLong ? t('trading.order.long') : t('trading.order.short'),
        symbol: order.symbol,
        quantity: parseFloat(order.origQty ?? '0'),
        price: parseFloat(order.price ?? '0').toFixed(2),
      }));
      return;
    }

    if (order.status === 'CANCELED') {
      announce(warning, 'low', order, t('trading.notifications.orderCancelled'), t('trading.notifications.orderCancelledDesc', { order: orderLabel }));
      return;
    }

    if (order.status === 'EXPIRED') {
      announce(info, 'low', order, t('trading.notifications.orderExpired'), t('trading.notifications.orderExpiredDesc', { order: orderLabel }));
    }
  }, [t, success, warning, info, announce]);

  useEffect(() => {
    const previousOrders = previousOrdersRef.current;
    previousOrdersRef.current = ordersById;
    if (!orderToastsEnabled) return;

    ordersById.forEach((order, orderId) => {
      const previous = previousOrders.get(orderId);
      if (previous && previous.status !== order.status) announceStatusChange(order, previous.status);
    });
  }, [ordersById, orderToastsEnabled, announceStatusChange]);
};
