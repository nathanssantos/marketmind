import type { PositionSide } from '@marketmind/types';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';
import { useEffect, useState } from 'react';
import { isPositive, toPositionSide, type OrderSide, type OrderTypeChoice } from './ticketOrder';
import { useProtectionLeg, type ProtectionLeg } from './useProtectionLeg';
import { useTicketQuote } from './useTicketQuote';

export interface TicketDraft {
  side: OrderSide;
  orderType: OrderTypeChoice;
  limitPrice: string;
  midPrice: number;
  marketPrice: number;
  referencePrice: number;
  hasReferencePrice: boolean;
  stopLoss: ProtectionLeg;
  takeProfit: ProtectionLeg;
  drawingSource: PositionSide | null;
  setLimitPrice: (price: string) => void;
  changeSide: (side: OrderSide) => void;
  changeOrderType: (orderType: OrderTypeChoice) => void;
  forgetDrawing: () => void;
  clearDrawing: () => void;
}

export const useTicketDraft = (symbol: string): TicketDraft => {
  const pendingPrefill = useQuickTradeStore((s) => s.pendingPrefill);
  const consumePrefill = useQuickTradeStore((s) => s.consumePrefill);

  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderTypeChoice>('MARKET');
  const [limitPrice, setLimitPrice] = useState('');
  const [drawingSource, setDrawingSource] = useState<PositionSide | null>(null);

  const { midPrice, marketPrice } = useTicketQuote(symbol, side);
  const referencePrice = orderType === 'LIMIT' ? parseFloat(limitPrice) : marketPrice;
  const hasReferencePrice = Number.isFinite(referencePrice) && isPositive(referencePrice);

  const stopLoss = useProtectionLeg(hasReferencePrice ? referencePrice : null, side);
  const takeProfit = useProtectionLeg(hasReferencePrice ? referencePrice : null, side);
  const { prefill: prefillStopLoss } = stopLoss;
  const { prefill: prefillTakeProfit } = takeProfit;

  useEffect(() => {
    if (!pendingPrefill) return;
    const drawing = consumePrefill();
    if (!drawing) return;
    const entry = parseFloat(drawing.entryPrice);
    setSide(drawing.side);
    setOrderType('LIMIT');
    setLimitPrice(drawing.entryPrice);
    prefillStopLoss(drawing.stopLoss, entry, drawing.side);
    prefillTakeProfit(drawing.takeProfit, entry, drawing.side);
    setDrawingSource(toPositionSide(drawing.side));
  }, [pendingPrefill, consumePrefill, prefillStopLoss, prefillTakeProfit]);

  const forgetDrawing = (): void => setDrawingSource(null);

  const changeSide = (nextSide: OrderSide): void => {
    if (nextSide === side) return;
    setSide(nextSide);
    forgetDrawing();
    stopLoss.followSide(nextSide);
    takeProfit.followSide(nextSide);
  };

  const changeOrderType = (nextType: OrderTypeChoice): void => {
    if (orderType === 'MARKET' && nextType === 'LIMIT' && midPrice > 0) setLimitPrice(midPrice.toString());
    setOrderType(nextType);
  };

  const clearDrawing = (): void => {
    forgetDrawing();
    setOrderType('MARKET');
    setLimitPrice('');
    stopLoss.clear();
    takeProfit.clear();
  };

  return {
    side,
    orderType,
    limitPrice,
    midPrice,
    marketPrice,
    referencePrice,
    hasReferencePrice,
    stopLoss,
    takeProfit,
    drawingSource,
    setLimitPrice,
    changeSide,
    changeOrderType,
    forgetDrawing,
    clearDrawing,
  };
};
