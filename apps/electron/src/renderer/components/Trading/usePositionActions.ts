import { useBackendFuturesTrading } from '@renderer/hooks/useBackendFuturesTrading';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useToast } from '@renderer/hooks/useToast';
import { useTranslation } from 'react-i18next';

const PRICE_GIVEN_BY_THE_EXCHANGE = '0';

export interface ActionablePosition {
  id?: string;
  side?: string;
  quantity?: string;
  entriesToClose?: number;
  quantityToClose?: string;
}

interface PositionActionsOptions {
  symbol: string;
  walletId: string | undefined;
  position: ActionablePosition | null;
  isSpotAccount: boolean;
}

interface PositionActions {
  reverse: () => Promise<boolean>;
  isReversing: boolean;
  close: () => Promise<boolean>;
  isClosing: boolean;
}

export const usePositionActions = ({ symbol, walletId, position, isSpotAccount }: PositionActionsOptions): PositionActions => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const {
    reversePosition,
    isReversingPosition,
    closePositionAndCancelOrders,
    isClosingPositionAndCancellingOrders,
    cancelAllOrders,
    isCancellingAllOrders,
  } = useBackendFuturesTrading(walletId ?? '');
  const { closeExecution, isClosingExecution } = useBackendTradingMutations();

  const reverse = async (): Promise<boolean> => {
    if (!walletId || !position) return false;
    try {
      const result = await reversePosition({ walletId, symbol, positionId: position.id });
      if (!('success' in result) || result.success) return true;
      toastError(t('futures.reverseFailed'), 'error' in result && typeof result.error === 'string' ? result.error : undefined);
    } catch (error) {
      toastError(t('futures.reverseFailed'), error instanceof Error ? error.message : String(error));
    }
    return false;
  };

  const close = async (): Promise<boolean> => {
    if (!walletId || !position) return false;
    try {
      if (isSpotAccount && position.id) {
        await cancelAllOrders({ walletId, symbol });
        await closeExecution(position.id, PRICE_GIVEN_BY_THE_EXCHANGE);
      } else {
        await closePositionAndCancelOrders({ walletId, symbol, positionId: position.id });
      }
      return true;
    } catch (error) {
      toastError(t('futures.closePositionFailed'), error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  return {
    reverse,
    isReversing: isReversingPosition,
    close,
    isClosing: isClosingPositionAndCancellingOrders || isClosingExecution || isCancellingAllOrders,
  };
};
