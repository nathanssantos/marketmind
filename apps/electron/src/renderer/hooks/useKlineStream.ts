import type { TimeInterval, KlineUpdatePayload, MarketType } from '@marketmind/types';
import { useEffect, useRef } from 'react';
import { trpc } from '../utils/trpc';
import { useKlineSubscription, useSocketEvent } from './socket';

interface KlineStreamOptions {
  symbol: string;
  interval: TimeInterval;
  onKlineUpdate: (kline: KlineUpdatePayload) => void;
  enabled?: boolean;
  marketType?: MarketType;
}

export const useKlineStream = ({ symbol, interval, onKlineUpdate, enabled = true, marketType = 'FUTURES' }: KlineStreamOptions): void => {
  const { mutate: subscribeStream } = trpc.kline.subscribeStream.useMutation();
  const { mutate: unsubscribeStream } = trpc.kline.unsubscribeStream.useMutation();
  const subscribedRef = useRef(false);
  const onKlineUpdateRef = useRef(onKlineUpdate);

  useEffect(() => {
    onKlineUpdateRef.current = onKlineUpdate;
  }, [onKlineUpdate]);

  useEffect(() => {
    if (!enabled || !symbol) return;
    if (!subscribedRef.current) {
      subscribeStream({ symbol, interval, marketType });
      subscribedRef.current = true;
    }
    return () => {
      if (subscribedRef.current) {
        unsubscribeStream({ symbol, interval, marketType });
        subscribedRef.current = false;
      }
    };
  }, [enabled, symbol, interval, marketType, subscribeStream, unsubscribeStream]);

  useKlineSubscription(enabled ? symbol : undefined, enabled ? interval : undefined, marketType);

  useSocketEvent(
    'kline:update',
    (kline) => {
      if (
        kline.symbol === symbol &&
        kline.interval === interval &&
        (kline.marketType === marketType || !kline.marketType)
      ) {
        onKlineUpdateRef.current(kline);
      }
    },
    enabled && !!symbol,
  );
};
