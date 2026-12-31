import type { MarketType } from '@marketmind/types';
import { Flex, Text, VStack } from '@chakra-ui/react';
import { Button } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useTicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { useToast } from '@renderer/hooks/useToast';
import { useTradingPref } from '@renderer/store/preferencesStore';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { formatChartPrice } from '@renderer/utils/formatters';
import { memo, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MarketSessionStrip } from '../MarketSessionStrip';
import { ConfirmOrderDialog } from './ConfirmOrderDialog';
import { OrderTypeRow } from './OrderTypeRow';
import { ProtectionField } from './ProtectionField';
import { SideSelector } from './SideSelector';
import { SizePresetsRow, SizeSlider, type TicketHandle } from './SizeControls';
import { SubmitOrderButton } from './SubmitOrderButton';
import { TicketFooter } from './TicketFooter';
import { TicketSummary } from './TicketSummary';
import { isPositive, priceFromPercent, type DisplayedOrderType, type OrderSide, type PendingOrder } from './ticketOrder';
import { usePlaceOrder } from './usePlaceOrder';
import { useTicketDraft } from './useTicketDraft';
import { useTicketOrder } from './useTicketOrder';

const PROTECTION_OCO_PREF_KEY = 'ticketProtectionOco';
const SKIP_MARKET_CONFIRM_PREF_KEY = 'ticketSkipMarketConfirm';
const DEFAULT_SL_PERCENT = 2;
const DEFAULT_TP_PERCENT = 3;

const FUTURES_SIDE_WORDS: Record<OrderSide, string> = { BUY: 'Long', SELL: 'Short' };

interface TradeTicketActionsProps extends TicketHandle {
  symbol: string;
  marketType?: MarketType;
}

export const TradeTicketActions = memo(({ symbol, marketType = 'FUTURES', ...handle }: TradeTicketActionsProps) => {
  if (perfMonitor.isEnabled()) perfMonitor.recordComponentRender('TradeTicket');
  const { t } = useTranslation();
  const { warning, error: toastError } = useToast();
  const { activeWallet } = useActiveWallet();
  const profile = useTicketAssetProfile(marketType);
  const draft = useTicketDraft(symbol);
  const order = useTicketOrder(symbol, profile, draft);
  const { pendingOrder, askToConfirm, dismiss, send, isSending } = usePlaceOrder({
    symbol,
    marketType: profile.marketType,
    onSent: draft.forgetDrawing,
  });
  const [isOco, setIsOco] = useTradingPref<boolean>(PROTECTION_OCO_PREF_KEY, true);
  const [skipsMarketConfirm] = useTradingPref<boolean>(SKIP_MARKET_CONFIRM_PREF_KEY, false);

  const { side, orderType, limitPrice, referencePrice, hasReferencePrice, stopLoss, takeProfit, drawingSource } = draft;
  const { reducesPosition, displayedType, tickSize, blockReason } = order;

  const protectionToSend = (): Pick<PendingOrder, 'stopLoss' | 'takeProfit' | 'protectionMode'> => {
    if (reducesPosition || !(stopLoss.isEnabled || takeProfit.isEnabled)) return {};
    return {
      ...(stopLoss.isEnabled ? { stopLoss: parseFloat(stopLoss.price).toString() } : {}),
      ...(takeProfit.isEnabled ? { takeProfit: parseFloat(takeProfit.price).toString() } : {}),
      protectionMode: isOco ? 'OCO' : 'INDEPENDENT',
    };
  };

  const placeOrder = (): void => {
    if (!activeWallet?.id) {
      warning(t('trading.ticket.noWallet'));
      return;
    }
    if (blockReason) {
      toastError(blockReason);
      return;
    }
    const orderToSend: PendingOrder = {
      side,
      price: referencePrice,
      quantity: order.quantity,
      orderType,
      displayedType,
      effect: order.effect,
      ...protectionToSend(),
    };
    if (orderType === 'MARKET' && skipsMarketConfirm) {
      void send(orderToSend);
      return;
    }
    askToConfirm(orderToSend);
  };

  const stepWithArrows = (event: KeyboardEvent<HTMLInputElement>, price: string, onChange: (price: string) => void): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (!isPositive(tickSize)) return;
    event.preventDefault();
    const base = parseFloat(price) || referencePrice;
    if (!isPositive(base)) return;
    onChange(formatChartPrice(event.key === 'ArrowUp' ? base + tickSize : base - tickSize));
  };

  const priceKeyHandler = (price: string, onChange: (price: string) => void) => (event: KeyboardEvent<HTMLInputElement>): void => {
    stepWithArrows(event, price, onChange);
    if (event.key === 'Enter') placeOrder();
  };

  const suggestedPrice = (percent: number): string =>
    hasReferencePrice ? formatChartPrice(priceFromPercent(referencePrice, percent, side)) : '';

  const sideLabels: Record<OrderSide, string> = profile.isFutures
    ? { BUY: t('chart.quickTrade.sideBuyLong'), SELL: t('chart.quickTrade.sideSellShort') }
    : { BUY: t('trading.ticket.buy'), SELL: t('trading.ticket.sell') };
  const orderTypeLabels: Record<DisplayedOrderType, string> = {
    MARKET: t('chart.quickTrade.orderTypeMarket'),
    LIMIT: t('chart.quickTrade.orderTypeLimit'),
    STOP: t('chart.quickTrade.orderTypeStop'),
  };

  return (
    <>
      <VStack gap={1.5} align="stretch" data-testid="trade-ticket">
        <SizePresetsRow symbol={symbol} showsLeverage={profile.showsLeverage} {...handle} />
        <SizeSlider />

        {profile.isStocks && order.marketStatus && <MarketSessionStrip status={order.marketStatus} />}

        <SideSelector
          side={side}
          sideLabels={sideLabels}
          onSideChange={draft.changeSide}
          oco={{ isOn: isOco, onChange: setIsOco, hasBothLegs: stopLoss.isEnabled && takeProfit.isEnabled }}
        />

        <OrderTypeRow
          orderType={orderType}
          labels={{ MARKET: orderTypeLabels.MARKET, LIMIT: displayedType === 'STOP' ? orderTypeLabels.STOP : orderTypeLabels.LIMIT }}
          onOrderTypeChange={draft.changeOrderType}
          limitPrice={limitPrice}
          midPrice={draft.midPrice}
          onLimitPriceChange={draft.setLimitPrice}
          onLimitPriceKeyDown={priceKeyHandler(limitPrice, draft.setLimitPrice)}
        />

        <VStack gap={1} align="stretch">
          <ProtectionField
            testId="trade-ticket-sl"
            label={t('chart.quickTrade.stopLoss')}
            leg={stopLoss}
            placeholder={suggestedPrice(-DEFAULT_SL_PERCENT)}
            invalid={order.isStopLossInvalid}
            dimmed={reducesPosition}
            onPriceKeyDown={priceKeyHandler(stopLoss.price, stopLoss.changePrice)}
          />
          <ProtectionField
            testId="trade-ticket-tp"
            label={t('chart.quickTrade.takeProfit')}
            leg={takeProfit}
            placeholder={suggestedPrice(DEFAULT_TP_PERCENT)}
            invalid={order.isTakeProfitInvalid}
            dimmed={reducesPosition}
            onPriceKeyDown={priceKeyHandler(takeProfit.price, takeProfit.changePrice)}
          />
          {reducesPosition && (
            <Text fontSize="2xs" color="fg.muted" px={0.5}>{t('chart.quickTrade.reduceNote')}</Text>
          )}
        </VStack>

        <TicketSummary profile={profile} draft={draft} order={order} />

        {drawingSource && (
          <Flex align="center" justify="space-between" px={1} py={0.5} bg="bg.muted" borderRadius="sm" gap={2}>
            <Text fontSize="2xs" color="fg.muted">
              {t('chart.quickTrade.fromDrawing', { tool: drawingSource === 'LONG' ? t('chart.tools.longPosition') : t('chart.tools.shortPosition') })}
            </Text>
            <Button size="2xs" fontSize="2xs" h="16px" variant="ghost" color="fg.muted" onClick={draft.clearDrawing}>{t('common.clear')}</Button>
          </Flex>
        )}

        <SubmitOrderButton
          order={order}
          side={side}
          sideWord={profile.isFutures ? FUTURES_SIDE_WORDS[side] : sideLabels[side]}
          price={hasReferencePrice ? referencePrice : null}
          isPaperWallet={activeWallet ? activeWallet.walletType === 'paper' : null}
          isSending={isSending}
          onSubmit={placeOrder}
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
          onConfirm={() => { void send(pendingOrder); }}
          onClose={dismiss}
        />
      )}
    </>
  );
});

TradeTicketActions.displayName = 'TradeTicketActions';
