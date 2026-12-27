import { ConfirmationDialog } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ClosingTradeSummary } from './ClosingTradeSummary';
import type { ClosableTrade } from './useOrderRowActions';

export interface CloseTradeDialogProps {
  request: { trade: ClosableTrade; currentPrice: number | null } | null;
  entriesToClose: number;
  onConfirm: () => void;
  onClose: () => void;
}

export const CloseTradeDialog = ({ request, entriesToClose, onConfirm, onClose }: CloseTradeDialogProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <ConfirmationDialog
      isOpen={!!request}
      onClose={onClose}
      onConfirm={onConfirm}
      title={t('trading.dialogs.chartClose.title')}
      description={request
        ? <ClosingTradeSummary trade={request.trade} currentPrice={request.currentPrice} entriesToClose={entriesToClose} />
        : undefined}
      confirmLabel={t('trading.dialogs.chartClose.submit')}
      isDestructive
      ignoreHeldEnter
    />
  );
};
