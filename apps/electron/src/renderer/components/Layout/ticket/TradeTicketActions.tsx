import type { MarketType } from '@marketmind/types';
import { VStack } from '@chakra-ui/react';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useTicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { formatChartPrice } from '@renderer/utils/formatters';
import { memo, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmOrderDialog } from './ConfirmOrderDialog';
import { DrawingSourceNote } from './DrawingSourceNote';
import { OrderTypeRow } from './OrderTypeRow';
import { ProtectionFields } from './ProtectionFields';
import { SideSelector } from './SideSelector';
import { SizePresetsRow, SizeSlider, type TicketHandle } from './SizeControls';
import { SubmitOrderButton } from './SubmitOrderButton';
import { TicketFooter } from './TicketFooter';
import { TicketSummary } from './TicketSummary';
import { isPositive, priceAfterStep, type DisplayedOrderType, type OrderSide } from './ticketOrder';
import { useTicketDraft } from './useTicketDraft';
import { useTicketOrder } from './useTicketOrder';
import { useTicketSubmission } from './useTicketSubmission';

interface TradeTicketActionsProps extends TicketHandle {
  symbol: string;
  marketType?: MarketType;
}

export const TradeTicketActions = memo(({ symbol, marketType = 'FUTURES', ...handle }: TradeTicketActionsProps) => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('TradeTicket');
  const { t } = useTranslation();
  const { activeWallet } = useActiveWallet();
  const profile = useTicketAssetProfile(marketType);
  const draft = useTicketDraft(symbol);
  const order = useTicketOrder(symbol, profile, draft);
  const { isOco, setIsOco, submit, pendingOrder, confirm, dismiss, isSending } = useTicketSubmission({ symbol, profile, draft, order });

  const { side, limitPrice, referencePrice, stopLoss, takeProfit } = draft;
  const { displayedType, tickSize } = order;

  const priceKeyHandler = (price: string, onChange: (price: string) => void) => (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') submit();
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !isPositive(tickSize)) return;
    event.preventDefault();
    const stepped = priceAfterStep(price, event.key === 'ArrowUp' ? tickSize : -tickSize, referencePrice);
    if (stepped !== null) onChange(formatChartPrice(stepped));
  };

  const sideLabels: Record<OrderSide, string> = profile.isFutures
    ? { BUY: t('chart.quickTrade.sideLong'), SELL: t('chart.quickTrade.sideShort') }
    : { BUY: t('trading.ticket.buy'), SELL: t('trading.ticket.sell') };
  const orderTypeLabels: Record<DisplayedOrderType, string> = {
    MARKET: t('chart.quickTrade.orderTypeMarket'),
    LIMIT: t('chart.quickTrade.orderTypeLimit'),
    STOP: t('chart.quickTrade.orderTypeStop'),
  };

  return (
    <>
      <VStack gap={1.5} align="stretch" data-testid="trade-ticket">
        <SizePresetsRow symbol={symbol} showsLeverage={profile.isFutures} {...handle} />
        <SizeSlider />

        <SideSelector
          side={side}
          sideLabels={sideLabels}
          onSideChange={draft.changeSide}
          oco={{ isOn: isOco, onChange: setIsOco, hasBothLegs: stopLoss.isEnabled && takeProfit.isEnabled }}
        />

        <OrderTypeRow
          orderType={draft.orderType}
          labels={{ MARKET: orderTypeLabels.MARKET, LIMIT: displayedType === 'STOP' ? orderTypeLabels.STOP : orderTypeLabels.LIMIT }}
          onOrderTypeChange={draft.changeOrderType}
          limitPrice={limitPrice}
          midPrice={draft.midPrice}
          onLimitPriceChange={draft.setLimitPrice}
          onLimitPriceKeyDown={priceKeyHandler(limitPrice, draft.setLimitPrice)}
        />

        <ProtectionFields draft={draft} order={order} priceKeyHandler={priceKeyHandler} />

        <TicketSummary profile={profile} draft={draft} order={order} />

        {draft.drawingSource && <DrawingSourceNote source={draft.drawingSource} onClear={draft.clearDrawing} />}

        <SubmitOrderButton
          order={order}
          side={side}
          sideWord={sideLabels[side]}
          price={draft.hasReferencePrice ? referencePrice : null}
          isPaperWallet={activeWallet ? activeWallet.walletType === 'paper' : null}
          isSending={isSending}
          onSubmit={submit}
        />

        <TicketFooter symbol={symbol} isFutures={profile.isFutures} />
      </VStack>

      {pendingOrder && (
        <ConfirmOrderDialog
          symbol={symbol}
          order={pendingOrder}
          profile={profile}
          terms={order}
          sideLabels={sideLabels}
          orderTypeLabels={orderTypeLabels}
          isSending={isSending}
          onConfirm={() => confirm(pendingOrder)}
          onClose={dismiss}
        />
      )}
    </>
  );
});

TradeTicketActions.displayName = 'TradeTicketActions';
