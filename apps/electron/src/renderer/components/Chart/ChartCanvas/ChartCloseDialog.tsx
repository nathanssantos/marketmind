import { Stack, Text } from '@chakra-ui/react';
import { ConfirmationDialog } from '@renderer/components/ui';
import { getKlineClose } from '@marketmind/types';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackendExecution } from '../orderLineTypes';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { ClosingTradeSummary } from '../../Trading/ClosingTradeSummary';
import { entriesClosedTogether, type ClosingWallet } from '../../Trading/entriesClosedTogether';
import { parseCloseTarget } from './closeOrderTargetParser';

interface ChartCloseDialogProps {
  orderToClose: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirmClose: () => void;
  allExecutions: BackendExecution[];
  manager: CanvasManager | null;
  symbol: string;
  wallet?: ClosingWallet | null;
}

interface ChartCloseVariant {
  title: string;
  description: ReactNode;
  confirmLabel: string;
}

type Translate = (key: string, vars?: Record<string, unknown>) => string;

const buildTrailingStopDisableVariant = (symbol: string, t: Translate): ChartCloseVariant => ({
  title: t('trading.dialogs.chartDisableTrailingStop.title', { symbol }),
  description: (
    <Stack gap={2}>
      <Text fontSize="sm" color="fg.muted">
        {t('trading.dialogs.chartDisableTrailingStop.section.scope.description')}
      </Text>
      <Text fontSize="sm" color="fg.muted">
        {t('trading.dialogs.chartDisableTrailingStop.section.exchange.description')}
      </Text>
      <Text fontSize="sm" color="fg.muted">
        {t('trading.dialogs.chartDisableTrailingStop.section.reenable.description')}
      </Text>
    </Stack>
  ),
  confirmLabel: t('trading.dialogs.chartDisableTrailingStop.submit'),
});

const buildVariant = (
  orderToClose: string,
  allExecutions: BackendExecution[],
  manager: CanvasManager | null,
  t: Translate,
  wallet: ClosingWallet | null | undefined,
): ChartCloseVariant | null => {
  if (orderToClose.startsWith('sltp:')) {
    const firstColon = orderToClose.indexOf(':');
    const secondColon = orderToClose.indexOf(':', firstColon + 1);
    const type = orderToClose.substring(firstColon + 1, secondColon);
    const typeLabel = type === 'stopLoss'
      ? t('trading.dialogs.chartRemoveSlTp.message.stopLoss')
      : t('trading.dialogs.chartRemoveSlTp.message.takeProfit');
    return {
      title: t('trading.dialogs.chartRemoveSlTp.title', { type: typeLabel }),
      description: (
        <Text fontSize="sm" color="fg.muted">
          {t('trading.dialogs.chartRemoveSlTp.description', { type: typeLabel })}
        </Text>
      ),
      confirmLabel: t('trading.dialogs.chartRemoveSlTp.submit', { type: typeLabel }),
    };
  }

  const exec = allExecutions.find((e) => e.id === orderToClose);
  if (!exec || !manager) return null;
  const klines = manager.getKlines();
  const lastKline = klines[klines.length - 1];
  if (!lastKline) return null;

  const currentPriceVal = getKlineClose(lastKline);

  return {
    title: t('trading.dialogs.chartClose.title'),
    description: (
      <ClosingTradeSummary
        trade={exec}
        currentPrice={currentPriceVal}
        entriesToClose={entriesClosedTogether(allExecutions, orderToClose, wallet).length}
      />
    ),
    confirmLabel: t('trading.dialogs.chartClose.submit'),
  };
};

export const ChartCloseDialog = ({
  orderToClose,
  onOpenChange,
  onConfirmClose,
  allExecutions,
  manager,
  symbol,
  wallet,
}: ChartCloseDialogProps): ReactElement => {
  const { t } = useTranslation();

  const isTrailingStopDisable = parseCloseTarget(orderToClose).kind === 'ts-disable';
  const closeVariant = orderToClose && !isTrailingStopDisable ? buildVariant(orderToClose, allExecutions, manager, t, wallet) : null;
  const variant = isTrailingStopDisable ? buildTrailingStopDisableVariant(symbol, t) : closeVariant;

  return (
    <ConfirmationDialog
      isOpen={!!orderToClose}
      onClose={() => onOpenChange(false)}
      onConfirm={onConfirmClose}
      title={variant?.title ?? ''}
      description={variant?.description}
      confirmLabel={variant?.confirmLabel}
      isDestructive
    />
  );
};
