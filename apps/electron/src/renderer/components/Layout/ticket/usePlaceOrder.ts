import type { MarketType } from '@marketmind/types';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useToast } from '@renderer/hooks/useToast';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PendingOrder } from './ticketOrder';

interface PlaceOrderInput {
  symbol: string;
  marketType: MarketType;
  onSent: () => void;
}

interface PlaceOrder {
  pendingOrder: PendingOrder | null;
  askToConfirm: (order: PendingOrder) => void;
  dismiss: () => void;
  send: (order: PendingOrder) => Promise<void>;
  isSending: boolean;
}

export const usePlaceOrder = ({ symbol, marketType, onSent }: PlaceOrderInput): PlaceOrder => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const { activeWallet } = useActiveWallet();
  const { createOrder, isCreatingOrder } = useBackendTradingMutations();
  const [pendingOrder, setPendingOrder] = useState<PendingOrder | null>(null);
  const dismiss = (): void => setPendingOrder(null);

  const send = async (order: PendingOrder): Promise<void> => {
    if (!activeWallet?.id) return;
    try {
      const { side, orderType, price, quantity, stopLoss, takeProfit, protectionMode } = order;
      const result = await createOrder({
        walletId: activeWallet.id,
        symbol,
        side,
        type: orderType,
        quantity,
        referencePrice: price,
        marketType,
        ...(orderType === 'LIMIT' ? { price: price.toString() } : {}),
        ...(stopLoss ? { stopLoss } : {}),
        ...(takeProfit ? { takeProfit } : {}),
        ...(protectionMode ? { protectionMode } : {}),
      });
      const { protectionErrors = [] } = result as { protectionErrors?: string[] };
      for (const protectionError of protectionErrors) toastError(t('trading.order.protectionFailed'), protectionError);
      onSent();
    } catch (error) {
      toastError(t('trading.order.failed'), error instanceof Error ? error.message : String(error));
    } finally {
      dismiss();
    }
  };

  return { pendingOrder, askToConfirm: setPendingOrder, dismiss, send, isSending: isCreatingOrder };
};
