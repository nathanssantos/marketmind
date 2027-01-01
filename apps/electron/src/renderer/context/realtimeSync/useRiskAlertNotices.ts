import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES, type NoticeKey, type RiskAlertPayload } from '@marketmind/types';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSocketEvent } from '../../hooks/socket';
import { usePreferencesStore } from '../../store/preferencesStore';
import { noticeText } from '../../utils/noticeText';
import { addLineForPosition, showLatestForPosition } from '../../utils/positionNotice';
import { toaster } from '../../utils/toaster';

const REPEATED_ALERT_COOLDOWN_MS = 300_000;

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

const showLiquidationRisk = (alert: RiskAlertPayload): void => {
  const alertName = alert.type.replaceAll('_', ' ');
  showLatestForPosition({
    kind: 'liquidation',
    positionId: alert.positionId ?? marginCallPosition(alert),
    title: alert.symbol ? `${alertName} — ${alert.symbol}` : alertName,
    description: alert.message,
  });
};

export const useRiskAlertNotices = (enabled: boolean): void => {
  const { t } = useTranslation();
  const shownAtByAlertRef = useRef<Map<string, number>>(new Map());

  const textOf = ({ translation, message }: RiskAlertPayload): ReturnType<typeof noticeText> =>
    noticeText(t, translation, { title: t('trading.order.protectionFailed'), message });

  const showEntryProtectionFailure = (alert: RiskAlertPayload): void => {
    const { title, message: description } = textOf(alert);
    const { level, positionId, symbol } = alert;
    if (level === RISK_ALERT_LEVELS.CRITICAL) {
      addLineForPosition({ kind: 'entry-protection', positionId, title, description, symbol });
      return;
    }
    toaster.create({ type: 'error', title, description, meta: { symbol } });
  };

  const showRefusedOrder = (alert: RiskAlertPayload, key: NoticeKey): void => {
    const { title, message: description } = textOf(alert);
    const { level, positionId, symbol } = alert;
    if (level !== RISK_ALERT_LEVELS.CRITICAL) {
      toaster.create({ type: 'warning', title, description, meta: { symbol } });
      return;
    }
    const kind = STOP_REFUSALS.has(key) ? 'stop-refused' : 'target-refused';
    showLatestForPosition({ kind, positionId, title, description, symbol });
  };

  const isShownRecently = ({ type, symbol = '', message }: RiskAlertPayload): boolean => {
    const alertKey = `${type}:${symbol}:${message}`;
    const shownAt = shownAtByAlertRef.current.get(alertKey) ?? 0;
    if (Date.now() - shownAt < REPEATED_ALERT_COOLDOWN_MS) return true;
    shownAtByAlertRef.current.set(alertKey, Date.now());
    return false;
  };

  useSocketEvent('risk:alert', (alert: RiskAlertPayload) => {
    if (alert.type === RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED) {
      showEntryProtectionFailure(alert);
      return;
    }
    if (REFUSED_ORDER_ALERTS.has(alert.type) && alert.translation) {
      showRefusedOrder(alert, alert.translation.key);
      return;
    }
    if (alert.type !== RISK_ALERT_TYPES.LIQUIDATION_RISK || alert.level !== RISK_ALERT_LEVELS.CRITICAL) return;
    if (usePreferencesStore.getState().ui['liquidationRiskToastsEnabled'] === false) return;
    if (!isShownRecently(alert)) showLiquidationRisk(alert);
  }, enabled);
};
