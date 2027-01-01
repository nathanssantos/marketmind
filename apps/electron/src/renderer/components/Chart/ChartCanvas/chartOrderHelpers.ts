import type { MarketType, PositionSide } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { roundTradingPrice } from '@marketmind/utils';
import type { RefObject } from 'react';
import type { EntryAnswer, UnconfirmedEntry } from './unconfirmedEntries';

export interface OptimisticEntryParams {
  id?: string;
  symbol: string;
  side: PositionSide;
  price: number;
  marketType: MarketType;
  quantity: string;
  rowIdsBefore: ReadonlySet<string>;
  setOptimisticExecutions: React.Dispatch<React.SetStateAction<UnconfirmedEntry[]>>;
  orderLoadingMapRef: RefObject<Map<string, number>>;
  manager: CanvasManager | null;
}

export const createOptimisticEntry = ({
  id: optimisticId = `opt-${Date.now()}`,
  symbol,
  side,
  price,
  marketType,
  quantity,
  rowIdsBefore,
  setOptimisticExecutions,
  orderLoadingMapRef,
  manager,
}: OptimisticEntryParams): string => {
  setOptimisticExecutions(prev => [...prev, {
    id: optimisticId,
    symbol,
    side,
    entryPrice: roundTradingPrice(price),
    quantity,
    stopLoss: null,
    takeProfit: null,
    status: 'pending',
    setupType: null,
    marketType,
    openedAt: new Date(),
    triggerKlineOpenTime: null,
    fibonacciProjection: null,
    rowIdsBefore,
  }]);
  orderLoadingMapRef.current.set(optimisticId, Date.now());
  manager?.markDirty('overlays');

  return optimisticId;
};

export interface SubmitEntryOrderParams {
  backendWalletId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  price: number;
  marketPrice: number;
  quantity: string;
  reduceOnly?: boolean;
  marketType: MarketType;
  addBackendOrder: (params: {
    walletId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'LIMIT' | 'STOP_MARKET';
    price?: string;
    stopPrice?: string;
    quantity: string;
    reduceOnly?: boolean;
    marketType?: MarketType;
  }) => Promise<EntryAnswer>;
}

export const submitEntryOrder = async ({
  backendWalletId,
  symbol,
  side,
  price,
  marketPrice,
  quantity,
  reduceOnly,
  marketType,
  addBackendOrder,
}: SubmitEntryOrderParams): Promise<EntryAnswer> => {
  const isBuy = side === 'BUY';
  const isAboveMarket = marketPrice > 0 && price > marketPrice;
  const isBelowMarket = marketPrice > 0 && price < marketPrice;
  const useStopMarket = isBuy ? isAboveMarket : isBelowMarket;

  return addBackendOrder({
    walletId: backendWalletId,
    symbol,
    side,
    type: useStopMarket ? 'STOP_MARKET' : 'LIMIT',
    price: useStopMarket ? undefined : roundTradingPrice(price),
    stopPrice: useStopMarket ? roundTradingPrice(price) : undefined,
    quantity,
    ...(reduceOnly === undefined ? {} : { reduceOnly }),
    marketType,
  });
};
