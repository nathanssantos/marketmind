import { useEffect, useMemo } from 'react';
import { CLIENT_TO_SERVER_EVENTS, ROOMS } from '@marketmind/types';
import { socketBus } from '../../services/socketBus';

export const usePriceSubscription = (symbols: readonly string[]): void => {
  const symbolsKey = useMemo(() => [...symbols].sort((a, b) => a.localeCompare(b)).join(','), [symbols]);

  useEffect(() => {
    if (!symbolsKey) return;
    const list = symbolsKey.split(',').filter(Boolean);
    const unsubs = list.map((symbol) =>
      socketBus.subscribeRoom({
        dedupKey: ROOMS.prices(symbol),
        subscribe: () => socketBus.emit(CLIENT_TO_SERVER_EVENTS.subscribePricesBatch, [symbol]),
        unsubscribe: () => socketBus.emit(CLIENT_TO_SERVER_EVENTS.unsubscribePrices, symbol),
      }),
    );
    return () => unsubs.forEach((fn) => fn());
  }, [symbolsKey]);
};
