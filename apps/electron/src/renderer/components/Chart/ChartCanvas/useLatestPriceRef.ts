import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { subscribeToPrice, usePriceStore } from '@renderer/store/priceStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';
import { useLatestRef } from '@renderer/hooks/useLatestRef';

interface UseLatestPriceRefProps {
  symbol?: string;
  klines: Kline[];
  managerRef: RefObject<CanvasManager | null>;
}

const livePriceOf = (symbol: string | undefined): number | null => (symbol ? usePriceStore.getState().getPrice(symbol) : null);

export const useLatestPriceRef = ({ symbol, klines, managerRef }: UseLatestPriceRefProps): RefObject<number> => {
  const lastKline = klines.at(-1);
  const klinePrice = lastKline ? getKlineClose(lastKline) : 0;
  const klinePriceRef = useLatestRef(klinePrice);
  const livePriceRef = useRef(livePriceOf(symbol));
  const latestPriceRef = useRef(livePriceOf(symbol) ?? klinePrice);

  useEffect(() => {
    const apply = (price: number): void => {
      if (price === latestPriceRef.current) return;
      latestPriceRef.current = price;
      managerRef.current?.markDirty('overlays');
    };
    livePriceRef.current = livePriceOf(symbol);
    apply(livePriceRef.current ?? klinePriceRef.current);
    if (!symbol) return;
    return subscribeToPrice(symbol, (price) => {
      perfMonitor.recordStoreWake('priceStore', symbol);
      if (price === livePriceRef.current) return;
      livePriceRef.current = price;
      apply(price);
    });
  }, [symbol, klinePriceRef, managerRef]);

  useEffect(() => {
    if (livePriceRef.current === null) latestPriceRef.current = klinePrice;
  }, [klinePrice]);

  return latestPriceRef;
};
