import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  AppNotificationPayload,
  NoticeKey,
  PositionClosedPayload,
  RiskAlertPayload,
  StreamReconnectedPayload,
  TradeNotificationPayload,
} from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { createPlatformAdapter } from '../adapters/factory';
import { useSocketEvent, useWalletSubscription, useAllWalletsBalanceSubscription } from '../hooks/socket';
import { socketBus } from '../services/socketBus';
import { QUERY_CONFIGS } from '../constants/queryPolicies';
import {
  mergeOrderCancelled,
  mergeOrderCreated,
  mergeOrderUpdate,
  mergeWalletBalanceUpdate,
} from '../services/socketCacheMerge';
import {
  markExecutionClosedInAllCaches,
  patchExecutionInAllCaches,
} from '../services/executionCacheSync';
import { trpc } from '../utils/trpc';
import { usePriceStore } from '../store/priceStore';
import { usePreferencesStore } from '../store/preferencesStore';
import { downWhileAwakeMs } from '../utils/connectionDrop';
import { noticeText } from '../utils/noticeText';
import { addLineForPosition, removeNoticesOfPosition, showLatestForPosition } from '../utils/positionNotice';
import { createSleepRecorder } from '../utils/sleepRecorder';
import { toaster } from '../utils/toaster';

const HOT_FLUSH_MS = 200;
const COLD_FLUSH_MS = 2000;
const LONGEST_DROP_WITHOUT_NOTICE_MS = 30_000;
const MS_PER_SECOND = 1000;

const COLD_KEYS = new Set(['setupStats', 'equityCurve']);

interface RealtimeTradingSyncProviderProps {
  walletId: string | undefined;
  allWalletIds?: readonly string[];
  showsNotices?: boolean;
  children: ReactNode;
}

const REFUSED_ORDER_ALERTS: ReadonlySet<RiskAlertPayload['type']> = new Set([
  RISK_ALERT_TYPES.ORDER_REJECTED,
  RISK_ALERT_TYPES.UNPROTECTED_POSITION,
]);

const STOP_REFUSALS: ReadonlySet<NoticeKey> = new Set(['stopRejected', 'stopRejectedWithoutReason', 'positionUnprotected']);

const marginCallPosition = ({ symbol, data }: RiskAlertPayload): string | undefined => {
  const positionSide = data?.['positionSide'];
  if (!symbol || typeof positionSide !== 'string') return undefined;
  const sideOfAmount = Number(data?.['positionAmount']) < 0 ? 'SHORT' : 'LONG';
  return `${symbol}:${positionSide === 'BOTH' ? sideOfAmount : positionSide}`;
};

export const RealtimeTradingSyncProvider = ({ walletId, allWalletIds, showsNotices = true, children }: RealtimeTradingSyncProviderProps) => {
  const recentAlertsRef = useRef<Map<string, number>>(new Map());
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const hasDisconnectedRef = useRef<boolean>(false);
  const [sleepRecorder] = useState(createSleepRecorder);
  const pendingHot = useRef(new Set<string>());
  const pendingCold = useRef(new Set<string>());
  const hotTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coldTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => sleepRecorder.start(), [sleepRecorder]);

  const flushHot = useCallback(() => {
    if (!walletId) return;
    const keys = pendingHot.current;
    pendingHot.current = new Set();
    hotTimeoutRef.current = null;

    if (keys.has('positions')) {
      void utils.trading.getPositions.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.autoTrading.getExecutionHistory.invalidate();
      void utils.trading.getSymbolTrailingConfig.invalidate();
    }
    if (keys.has('orders')) {
      void utils.trading.getOrders.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
    }
    if (keys.has('wallet')) {
      void utils.wallet.list.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
    }
  }, [walletId, utils]);

  const flushCold = useCallback(() => {
    if (!walletId) return;
    const keys = pendingCold.current;
    pendingCold.current = new Set();
    coldTimeoutRef.current = null;

    if (keys.has('setupStats')) void utils.analytics.getSetupStats.invalidate();
    if (keys.has('equityCurve')) void utils.analytics.getEquityCurve.invalidate();
  }, [walletId, utils]);

  const scheduleInvalidation = useCallback((...keys: string[]) => {
    for (const key of keys) {
      if (COLD_KEYS.has(key)) pendingCold.current.add(key);
      else pendingHot.current.add(key);
    }
    if (!hotTimeoutRef.current && pendingHot.current.size > 0) {
      hotTimeoutRef.current = setTimeout(flushHot, HOT_FLUSH_MS);
    }
    if (!coldTimeoutRef.current && pendingCold.current.size > 0) {
      coldTimeoutRef.current = setTimeout(flushCold, COLD_FLUSH_MS);
    }
  }, [flushHot, flushCold]);

  const scheduleRef = useRef(scheduleInvalidation);
  useEffect(() => {
    scheduleRef.current = scheduleInvalidation;
  });

  const { data: tradeExecutions } = trpc.trading.getTradeExecutions.useQuery(
    { walletId: walletId ?? '', limit: 100 },
    { enabled: !!walletId, staleTime: QUERY_CONFIGS.tradeExecutions.staleTime },
  );
  const { data: orders } = trpc.trading.getOrders.useQuery(
    { walletId: walletId ?? '', limit: 100 },
    { enabled: !!walletId, staleTime: QUERY_CONFIGS.orders.staleTime },
  );

  const requiredSymbolsKey = useMemo(() => {
    const symbols = new Set<string>();
    for (const exec of tradeExecutions ?? []) {
      if (exec.status === 'open' || exec.status === 'pending') symbols.add(exec.symbol);
    }
    for (const order of orders ?? []) {
      if (order.status === 'NEW' || order.status === 'PARTIALLY_FILLED') symbols.add(order.symbol);
    }
    return [...symbols].sort().join(',');
  }, [tradeExecutions, orders]);

  useEffect(() => {
    if (!requiredSymbolsKey) return;
    const symbols = requiredSymbolsKey.split(',').filter(Boolean);
    const unsubs = symbols.map((symbol) =>
      socketBus.subscribeRoom({
        dedupKey: `prices:${symbol}`,
        subscribe: () => socketBus.emit('subscribe:prices:batch', [symbol]),
        unsubscribe: () => socketBus.emit('unsubscribe:prices', symbol),
      }),
    );
    return () => unsubs.forEach((u) => u());
  }, [requiredSymbolsKey]);

  const subscribedWalletIdRef = useRef(walletId);
  useEffect(() => {
    const previousWalletId = subscribedWalletIdRef.current;
    subscribedWalletIdRef.current = walletId;
    if (!previousWalletId || previousWalletId === walletId) return;
    scheduleRef.current('positions', 'orders', 'wallet', 'setupStats', 'equityCurve');
  }, [walletId]);

  useWalletSubscription(walletId);
  useAllWalletsBalanceSubscription(allWalletIds ?? []);

  useSocketEvent('price:update', (data) => {
    usePriceStore.getState().updatePrice(data.symbol, data.price, 'websocket');
  });

  const patchExecutionCaches = useCallback((
    payload: Parameters<typeof patchExecutionInAllCaches>[2],
  ) => {
    if (!walletId) return;
    patchExecutionInAllCaches(queryClient, walletId, payload);
  }, [walletId, queryClient]);

  const closeExecutionInCaches = useCallback((
    payload: Parameters<typeof markExecutionClosedInAllCaches>[2],
  ) => {
    if (!walletId) return;
    markExecutionClosedInAllCaches(queryClient, walletId, payload);
  }, [walletId, queryClient]);

  useSocketEvent('position:update', (raw) => {
    const payload = raw as { id?: string; status?: string; pnl?: string | number; pnlPercent?: string | number; exitReason?: string; exitPrice?: string | number; [k: string]: unknown };
    if (payload?.id && payload.status !== 'closed') {
      patchExecutionCaches(payload as { id: string });
    }
    if (payload?.id && payload.status === 'closed') {
      removeNoticesOfPosition(payload.id);
      const toNum = (v: unknown): number | undefined =>
        typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : undefined;
      closeExecutionInCaches({
        positionId: payload.id,
        pnl: toNum(payload.pnl) ?? 0,
        pnlPercent: toNum(payload.pnlPercent) ?? 0,
        ...(payload.exitReason !== undefined ? { exitReason: payload.exitReason } : {}),
        ...(toNum(payload.exitPrice) !== undefined ? { exitPrice: toNum(payload.exitPrice)! } : {}),
      });
      scheduleRef.current('positions', 'wallet', 'setupStats', 'equityCurve');
      return;
    }
    scheduleRef.current('positions');
  }, !!walletId);

  useSocketEvent('position:closed', (data: PositionClosedPayload) => {
    closeExecutionInCaches(data);
    removeNoticesOfPosition(data.positionId);
    scheduleRef.current('positions', 'wallet', 'setupStats', 'equityCurve');
  }, !!walletId);

  useSocketEvent('order:update', (raw) => {
    if (!walletId) return;
    const payload = raw as Record<string, unknown> & { orderId?: string; id?: string };
    if (payload?.orderId || payload?.id) {
      utils.trading.getOrders.setData(
        { walletId, limit: 100 },
        (prev) => mergeOrderUpdate(prev, payload as never),
      );
    }
    scheduleRef.current('orders', 'wallet', 'positions');
  }, !!walletId);

  useSocketEvent('order:created', (raw) => {
    if (!walletId) return;
    const payload = raw as Record<string, unknown> & { orderId?: string; id?: string };
    if (payload?.orderId || payload?.id) {
      utils.trading.getOrders.setData(
        { walletId, limit: 100 },
        (prev) => mergeOrderCreated(prev, payload as never),
      );
    }
    scheduleRef.current('orders');
  }, !!walletId);

  useSocketEvent('order:cancelled', (data) => {
    if (!walletId) return;
    if (data?.orderId) {
      utils.trading.getOrders.setData(
        { walletId, limit: 100 },
        (prev) => mergeOrderCancelled(prev, data.orderId),
      );
    }
    scheduleRef.current('orders', 'wallet', 'positions');
  }, !!walletId);

  useSocketEvent('wallet:update', (raw) => {
    const payload = raw as { walletId?: string } | null | undefined;
    const targetWalletId = payload?.walletId ?? walletId;
    if (!targetWalletId) return;
    utils.wallet.list.setData(undefined, (prev) =>
      mergeWalletBalanceUpdate(prev as never, targetWalletId, raw as never)
    );
    if (targetWalletId === walletId) scheduleRef.current('wallet');
  }, true);

  useSocketEvent('stream:reconnected', (data: StreamReconnectedPayload) => {
    scheduleRef.current('positions', 'orders', 'wallet', 'setupStats', 'equityCurve');
    if (!showsNotices) return;
    const downMs = downWhileAwakeMs(data.down, sleepRecorder);
    if (downMs > LONGEST_DROP_WITHOUT_NOTICE_MS || data.reason === 'listenkey_expired') {
      toaster.create({
        type: 'info',
        ...(data.reason === 'listenkey_expired'
          ? { title: t('streamReconnected.sessionRenewed.title'), description: t('streamReconnected.sessionRenewed.message') }
          : {
              title: t('streamReconnected.connectionDropped.title'),
              description: t('streamReconnected.connectionDropped.message', { seconds: Math.floor(downMs / MS_PER_SECOND) }),
            }),
        duration: 5000,
      });
    }
  }, !!walletId);

  useSocketEvent('risk:alert', (alert: RiskAlertPayload) => {
    if (alert.type === RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED) {
      const { title, message } = noticeText(t, alert.translation, {
        title: t('trading.order.protectionFailed'),
        message: alert.message,
      });
      if (alert.level === RISK_ALERT_LEVELS.CRITICAL) {
        addLineForPosition({
          kind: 'entry-protection',
          positionId: alert.positionId,
          title,
          description: message,
          symbol: alert.symbol,
        });
        return;
      }
      toaster.create({ type: 'error', title, description: message, meta: { symbol: alert.symbol } });
      return;
    }
    if (REFUSED_ORDER_ALERTS.has(alert.type) && alert.translation) {
      const { title, message } = noticeText(t, alert.translation, {
        title: t('trading.order.protectionFailed'),
        message: alert.message,
      });
      const { symbol } = alert;
      if (alert.level !== RISK_ALERT_LEVELS.CRITICAL) {
        toaster.create({ type: 'warning', title, description: message, meta: { symbol } });
        return;
      }
      showLatestForPosition({
        kind: STOP_REFUSALS.has(alert.translation.key) ? 'stop-refused' : 'target-refused',
        positionId: alert.positionId,
        title,
        description: message,
        symbol,
      });
      return;
    }
    if (alert.type !== 'LIQUIDATION_RISK' || alert.level !== 'critical') return;
    if (usePreferencesStore.getState().ui['liquidationRiskToastsEnabled'] === false) return;
    const dedupKey = `${alert.type}:${alert.symbol ?? ''}:${alert.message}`;
    const lastShown = recentAlertsRef.current.get(dedupKey) ?? 0;
    const COOLDOWN_MS = 5 * 60 * 1000;
    if (Date.now() - lastShown < COOLDOWN_MS) return;
    recentAlertsRef.current.set(dedupKey, Date.now());

    showLatestForPosition({
      kind: 'liquidation',
      positionId: alert.positionId ?? marginCallPosition(alert),
      title: alert.symbol ? `${alert.type.replace(/_/g, ' ')} — ${alert.symbol}` : alert.type.replace(/_/g, ' '),
      description: alert.message,
    });
  }, !!walletId && showsNotices);

  useSocketEvent('trade:notification', (notification: TradeNotificationPayload) => {
    void (async () => {
    if (notification.type !== 'TRAILING_STOP_UPDATED') {
      const toastType: 'success' | 'error' | 'info' =
        notification.type === 'POSITION_CLOSED'
          ? parseFloat(notification.data.pnl ?? '0') >= 0
            ? 'success'
            : 'error'
          : notification.type === 'POSITION_PARTIAL_CLOSE'
            ? parseFloat(notification.data.pnl ?? '0') >= 0
              ? 'success'
              : 'error'
            : notification.type === 'POSITION_OPENED' || notification.type === 'POSITION_PYRAMIDED'
              ? 'info'
              : 'success';
      toaster.create({
        title: notification.title,
        description: notification.body,
        type: toastType,
        duration: notification.data.exitReason === 'LIQUIDATION' ? Infinity : 8000,
        meta: { symbol: notification.data.symbol },
      });
    }

    try {
      const adapter = await createPlatformAdapter();
      const isSupported = await adapter.notification.isSupported();
      if (isSupported) {
        await adapter.notification.show({
          title: notification.title,
          body: notification.body,
          urgency: notification.urgency,
        });
      }
    } catch {
    }

    })();
  }, !!walletId && showsNotices);

  useSocketEvent('notification', (notification: AppNotificationPayload) => {
    const { title, message } = noticeText(t, notification.translation, notification);
    toaster.create({ type: notification.type, title, description: message });
  }, !!walletId && showsNotices);

  useEffect(() => {
    const handleConnect = (): void => {
      if (hasDisconnectedRef.current) {
        hasDisconnectedRef.current = false;
        scheduleRef.current('positions', 'orders', 'wallet', 'setupStats', 'equityCurve');
      }
    };
    const handleDisconnect = (): void => {
      hasDisconnectedRef.current = true;
    };
    const sock = socketBus.getSocket();
    if (!sock) return;
    sock.on('connect', handleConnect);
    sock.on('disconnect', handleDisconnect);
    return () => {
      sock.off('connect', handleConnect);
      sock.off('disconnect', handleDisconnect);
    };
  }, []);

  return <>{children}</>;
};
