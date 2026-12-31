import { Flex } from '@chakra-ui/react';
import { Button, ConfirmationDialog } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendFuturesTrading } from '@renderer/hooks/useBackendFuturesTrading';
import { useToast } from '@renderer/hooks/useToast';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuGrid3X3, LuShield } from 'react-icons/lu';
import { PiBroom } from 'react-icons/pi';
import { GridOrderPopover } from '../GridOrderPopover';
import { TrailingStopPopover } from '../TrailingStopPopover';

interface TicketActionProps {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  loading?: boolean;
}

const TicketAction = ({ icon, label, onClick, loading }: TicketActionProps): ReactElement => (
  <Button size="2xs" variant="ghost" color="fg.muted" fontWeight="normal" fontSize="2xs" css={{ paddingInline: '4px !important', '& svg': { boxSize: 3 } }} onClick={onClick} loading={loading}>
    {icon}
    {label}
  </Button>
);

const CancelOrdersAction = ({ symbol }: { symbol: string }): ReactElement => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const { activeWallet } = useActiveWallet();
  const { cancelAllOrders, isCancellingAllOrders } = useBackendFuturesTrading(activeWallet?.id ?? '');
  const [isAsking, setIsAsking] = useState(false);

  const cancelOrders = async (): Promise<void> => {
    if (!activeWallet?.id) return;
    try {
      await cancelAllOrders({ walletId: activeWallet.id, symbol });
    } catch (error) {
      toastError(t('futures.cancelOrdersFailed'), error instanceof Error ? error.message : String(error));
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <>
      <TicketAction icon={<PiBroom />} label={t('chart.quickTrade.cancelOrders')} onClick={() => setIsAsking(true)} loading={isCancellingAllOrders} />
      <ConfirmationDialog
        isOpen={isAsking}
        onClose={() => setIsAsking(false)}
        onConfirm={() => { void cancelOrders(); }}
        title={t('futures.cancelOrdersConfirmTitle')}
        description={t('futures.cancelOrdersConfirmDescription', { symbol })}
        confirmLabel={t('futures.cancelOrders')}
        isDestructive
        isLoading={isCancellingAllOrders}
      />
    </>
  );
};

export const TicketFooter = ({ symbol, isFutures }: { symbol: string; isFutures: boolean }): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex wrap="wrap" align="center" justify="space-between" data-testid="trade-ticket-actions">
      {isFutures && <CancelOrdersAction symbol={symbol} />}
      <GridOrderPopover triggerElement={<TicketAction icon={<LuGrid3X3 />} label={t('chart.quickTrade.gridOrders')} />} />
      <TrailingStopPopover symbol={symbol} triggerElement={<TicketAction icon={<LuShield />} label={t('chart.quickTrade.trailingStop')} />} />
    </Flex>
  );
};
