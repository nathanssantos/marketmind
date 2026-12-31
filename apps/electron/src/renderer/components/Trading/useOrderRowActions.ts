import type { MarketType, Order } from '@marketmind/types';
import { useToast } from '@renderer/hooks/useToast';
import { usePriceStore } from '@renderer/store/priceStore';
import { cancelFailureReason } from '@renderer/utils/cancelFailureReason';
import { errorMessageOf } from '@renderer/utils/errorMessage';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CloseTradeDialogProps } from './CloseTradeDialog';
import { entriesClosedTogether, isPaperWallet, type ClosableEntry, type ClosingWallet } from './entriesClosedTogether';

export interface ClosableTrade extends ClosableEntry {
  entryPrice: string;
}

interface OrderToCancel {
  walletId: string;
  symbol: string;
  orderId: string;
  marketType?: MarketType;
}

interface CancelAnswer {
  status: 'CANCELED' | 'EXECUTED' | 'NOT_CONFIRMED';
  reason?: string;
}

interface OrderRowActionsInput {
  orders: Order[];
  tradeExecutions: ClosableTrade[];
  wallet: (ClosingWallet & { id: string; marketType?: MarketType | null }) | null | undefined;
  sendCancel: (order: OrderToCancel) => Promise<CancelAnswer>;
  sendClose: (tradeId: string, exitPrice: string) => Promise<unknown>;
}

interface OrderRowActions {
  cancelOrder: (id: string) => void;
  requestClose: (id: string) => void;
  closeDialog: CloseTradeDialogProps;
}

const PRICE_NOT_KNOWN = '';

const lastPriceOf = (symbol: string): number | null => {
  const price = usePriceStore.getState().getPrice(symbol);
  return price !== null && price > 0 ? price : null;
};

const exitPriceToSend = (trade: ClosableTrade, wallet: ClosingWallet | null | undefined): string => {
  const lastPrice = lastPriceOf(trade.symbol);
  if (lastPrice !== null) return lastPrice.toString();
  return isPaperWallet(wallet) ? PRICE_NOT_KNOWN : trade.entryPrice;
};

export const useOrderRowActions = ({ orders, tradeExecutions, wallet, sendCancel, sendClose }: OrderRowActionsInput): OrderRowActions => {
  const { t } = useTranslation();
  const { success: toastSuccess, error: toastError } = useToast();
  const [closeRequest, setCloseRequest] = useState<CloseTradeDialogProps['request']>(null);
  const idsInFlight = useRef(new Set<string>());

  const sendOnce = async (id: string, send: () => Promise<void>): Promise<void> => {
    if (idsInFlight.current.has(id)) return;
    idsInFlight.current.add(id);
    try {
      await send();
    } finally {
      idsInFlight.current.delete(id);
    }
  };

  const cancelOrder = (id: string): void => {
    const order = orders.find((candidate) => candidate.id === id);
    if (!order || !wallet) return;
    void sendOnce(id, async () => {
      try {
        const marketType = wallet.marketType ?? order.marketType;
        const { status, reason } = await sendCancel({ walletId: wallet.id, symbol: order.symbol, orderId: order.orderId, marketType });
        if (status === 'CANCELED') {
          toastSuccess(t('trading.order.cancelSuccess'));
          return;
        }
        toastError(t('trading.order.cancelFailed'), status === 'EXECUTED' ? t('trading.order.entryAlreadyTriggered') : reason);
      } catch (error) {
        toastError(t('trading.order.cancelFailed'), cancelFailureReason(error, t));
      }
    });
  };

  const requestClose = (id: string): void => {
    const trade = tradeExecutions.find((execution) => execution.id === id);
    if (trade) setCloseRequest({ trade, currentPrice: lastPriceOf(trade.symbol) });
  };

  const confirmClose = (): void => {
    if (!closeRequest) return;
    const { trade } = closeRequest;
    setCloseRequest(null);
    void sendOnce(trade.id, async () => {
      try {
        await sendClose(trade.id, exitPriceToSend(trade, wallet));
      } catch (error) {
        toastError(t('trading.order.closeFailed'), errorMessageOf(error));
      }
    });
  };

  return {
    cancelOrder,
    requestClose,
    closeDialog: {
      request: closeRequest,
      entriesToClose: entriesClosedTogether(tradeExecutions, closeRequest?.trade.id ?? null, wallet).length,
      onConfirm: confirmClose,
      onClose: () => setCloseRequest(null),
    },
  };
};
