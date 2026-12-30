import type { FuturesOrder, FuturesPosition } from '@marketmind/types';
import type { FuturesOrderParams, IExchangeFuturesClient } from '../../exchange';
import { fakeBinance } from './fake-binance-exchange';
import { createFakeFuturesExchange } from './fake-futures-exchange';

const FIRST_ENTRY_ORDER_ID = 9_000_000_001;

type EntryClient = Pick<IExchangeFuturesClient, 'getPosition' | 'setLeverage' | 'setMarginType' | 'submitOrder' | 'getOrderEntryFee'>;

export const createFakeAutoTradingExchange = () => {
  const protection = createFakeFuturesExchange();
  let marketPrice = 0;
  let filledEntries: number[] = [];
  let entryRequests = 0;
  let entryRefusal: Error | null = null;
  let beforeFill: () => Promise<void> = async () => {};

  const holdPosition = (symbol: string, quantity: number, entryPrice: number): void => {
    fakeBinance.state.futuresPositions = [{ symbol, positionAmt: String(quantity), entryPrice: String(entryPrice) }];
  };

  const fill = (symbol: string, quantity: number): void => {
    const [held] = fakeBinance.state.futuresPositions;
    const heldQuantity = parseFloat(held?.positionAmt ?? '0');
    const heldValue = heldQuantity * parseFloat(held?.entryPrice ?? '0');
    const total = heldQuantity + quantity;
    holdPosition(symbol, total, (heldValue + quantity * marketPrice) / total);
  };

  const entryClient: EntryClient = {
    getPosition: async (symbol) => {
      const held = fakeBinance.state.futuresPositions.find((position) => position.symbol === symbol);
      return held ? ({ ...held, positionSide: 'BOTH' } as FuturesPosition) : null;
    },
    setLeverage: async (symbol, leverage) => ({ symbol, leverage, maxNotionalValue: '0' }),
    setMarginType: async () => {},
    getOrderEntryFee: async () => null,
    submitOrder: async ({ symbol, side, type, quantity }: FuturesOrderParams) => {
      entryRequests += 1;
      if (entryRefusal) throw entryRefusal;
      await beforeFill();
      filledEntries = [...filledEntries, parseFloat(quantity ?? '0')];
      fill(symbol, parseFloat(quantity ?? '0'));
      return {
        orderId: String(FIRST_ENTRY_ORDER_ID + filledEntries.length), symbol, side, type, status: 'FILLED',
        price: '0', avgPrice: String(marketPrice), origQty: quantity, executedQty: quantity,
      } as FuturesOrder;
    },
  };

  return {
    clientFor: (wallet: Parameters<typeof protection.clientFor>[0]) => ({ ...protection.clientFor(wallet), ...entryClient }),
    openAlgoOrders: protection.openAlgoOrders,
    filledEntries: () => filledEntries,
    entryRequests: () => entryRequests,
    marketPrice: () => marketPrice,
    moveMarketTo: (price: number) => {
      marketPrice = price;
    },
    holdPosition,
    whileTheEntryIsSent: (event: () => Promise<void>) => {
      beforeFill = event;
    },
    refuseEntries: (error: Error) => {
      entryRefusal = error;
    },
    acceptEntries: () => {
      entryRefusal = null;
    },
    reset: () => {
      protection.reset();
      fakeBinance.reset();
      marketPrice = 0;
      filledEntries = [];
      entryRequests = 0;
      entryRefusal = null;
      beforeFill = async () => {};
    },
  };
};
