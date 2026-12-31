import type { AppNotificationPayload, TradeNotificationPayload } from '@marketmind/types';
import { useTranslation } from 'react-i18next';
import { createPlatformAdapter } from '../../adapters/factory';
import { useSocketEvent } from '../../hooks/socket';
import { noticeText } from '../../utils/noticeText';
import { toaster } from '../../utils/toaster';

const TRADE_TOAST_MS = 8000;

const CLOSING_TYPES: ReadonlySet<TradeNotificationPayload['type']> = new Set(['POSITION_CLOSED', 'POSITION_PARTIAL_CLOSE']);
const OPENING_TYPES: ReadonlySet<TradeNotificationPayload['type']> = new Set(['POSITION_OPENED', 'POSITION_PYRAMIDED']);

const toastTypeOf = ({ type, data }: TradeNotificationPayload): 'success' | 'error' | 'info' => {
  if (CLOSING_TYPES.has(type)) return parseFloat(data.pnl ?? '0') >= 0 ? 'success' : 'error';
  return OPENING_TYPES.has(type) ? 'info' : 'success';
};

const showTradeToast = (notification: TradeNotificationPayload): void => {
  const { title, body, data } = notification;
  toaster.create({
    title,
    description: body,
    type: toastTypeOf(notification),
    duration: data.exitReason === 'LIQUIDATION' ? Infinity : TRADE_TOAST_MS,
    meta: { symbol: data.symbol },
  });
};

const showOnDesktop = async ({ title, body, urgency }: TradeNotificationPayload): Promise<void> => {
  try {
    const { notification } = await createPlatformAdapter();
    if (await notification.isSupported()) await notification.show({ title, body, urgency });
  } catch (error) {
    console.warn('[notifications] the desktop did not show the trade notice', error);
  }
};

export const useTradeNotices = (enabled: boolean): void => {
  const { t } = useTranslation();

  useSocketEvent('trade:notification', (notification: TradeNotificationPayload) => {
    if (notification.type !== 'TRAILING_STOP_UPDATED') showTradeToast(notification);
    void showOnDesktop(notification);
  }, enabled);

  useSocketEvent('notification', (notification: AppNotificationPayload) => {
    const { title, message } = noticeText(t, notification.translation, notification);
    toaster.create({ type: notification.type, title, description: message });
  }, enabled);
};
