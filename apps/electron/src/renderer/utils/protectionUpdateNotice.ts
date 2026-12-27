import type { ProtectionUpdateLeg, ProtectionUpdateReport } from '@marketmind/types';
import type { TFunction } from 'i18next';

interface Notice {
  title: string;
  description: string;
}

export const protectionUpdateNotice = (t: TFunction, { refused, changed }: ProtectionUpdateReport): Notice | null => {
  const wasOnlyOneLegRequested = refused.length + changed.length < 2;
  if (wasOnlyOneLegRequested) return null;

  const reasonFor = (wanted: ProtectionUpdateLeg): string | undefined => refused.find(({ leg }) => leg === wanted)?.reason;
  const stopLossReason = reasonFor('stopLoss');
  const takeProfitReason = reasonFor('takeProfit');

  if (stopLossReason !== undefined && takeProfitReason !== undefined) {
    return {
      title: t('trading.order.stopLossAndTakeProfitNotChanged.title'),
      description: t('trading.order.stopLossAndTakeProfitNotChanged.message', { stopLossReason, takeProfitReason }),
    };
  }
  if (stopLossReason !== undefined) {
    return {
      title: t('trading.order.stopLossNotChanged.title'),
      description: t('trading.order.stopLossNotChanged.message', { reason: stopLossReason }),
    };
  }
  return {
    title: t('trading.order.takeProfitNotChanged.title'),
    description: t('trading.order.takeProfitNotChanged.message', { reason: takeProfitReason }),
  };
};
