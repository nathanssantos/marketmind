import type { TimeInterval, KlineUpdatePayload, MarketType } from '@marketmind/types';
import { useEffect, useRef } from 'react';
import { trpc } from '../utils/trpc';
import { useKlineSubscription, useSocketEvent } from './socket';

export const useKlineStream = (
  symbol: string,
  interval: TimeInterval,
  onKlineUpdate: (kline: KlineUpdatePayload) => void,
  enabled = true,
  marketType: MarketType = 'FUTURES',
): void => {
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
