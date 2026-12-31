import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useToast } from '@renderer/hooks/useToast';
import { useTradingPref } from '@renderer/store/preferencesStore';
import { useTranslation } from 'react-i18next';
import { protectionToSend, type PendingOrder } from './ticketOrder';
import { usePlaceOrder } from './usePlaceOrder';
import type { TicketDraft } from './useTicketDraft';
import type { TicketOrder } from './useTicketOrder';

const PROTECTION_OCO_PREF_KEY = 'ticketProtectionOco';
const SKIP_MARKET_CONFIRM_PREF_KEY = 'ticketSkipMarketConfirm';

interface TicketSubmissionInput {
  symbol: string;
  profile: TicketAssetProfile;
  draft: TicketDraft;
  order: TicketOrder;
}

interface TicketSubmission {
  isOco: boolean;
  setIsOco: (isOco: boolean) => void;
  submit: () => void;
  pendingOrder: PendingOrder | null;
  confirm: (order: PendingOrder) => void;
  dismiss: () => void;
  isSending: boolean;
}

export const useTicketSubmission = ({ symbol, profile, draft, order }: TicketSubmissionInput): TicketSubmission => {
  const { t } = useTranslation();
  const { warning, error: toastError } = useToast();
  const { activeWallet } = useActiveWallet();
  const { pendingOrder, askToConfirm, dismiss, send, isSending } = usePlaceOrder({
    symbol,
    marketType: profile.marketType,
    onSent: draft.forgetDrawing,
  });
  const [isOco, setIsOco] = useTradingPref<boolean>(PROTECTION_OCO_PREF_KEY, true);
  const [skipsMarketConfirm] = useTradingPref<boolean>(SKIP_MARKET_CONFIRM_PREF_KEY, false);

  const submit = (): void => {
    if (!activeWallet?.id) {
      warning(t('trading.ticket.noWallet'));
      return;
    }
    if (order.blockReason) {
      toastError(order.blockReason);
      return;
    }
    const { side, orderType, referencePrice, stopLoss, takeProfit } = draft;
    const orderToSend: PendingOrder = {
      side,
      price: referencePrice,
      quantity: order.quantity,
      orderType,
      displayedType: order.displayedType,
      effect: order.effect,
      ...(order.reducesPosition ? {} : protectionToSend({ stopLoss, takeProfit, isOco })),
    };
    if (orderType === 'MARKET' && skipsMarketConfirm) {
      void send(orderToSend);
      return;
    }
    askToConfirm(orderToSend);
  };

  return { isOco, setIsOco, submit, pendingOrder, confirm: (confirmed) => { void send(confirmed); }, dismiss, isSending };
};
