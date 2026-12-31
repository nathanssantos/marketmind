import type { MarketDataTicks } from '@stoqey/ib';

type TickOfTheApi = Parameters<MarketDataTicks['get']>[0];

export const getTickValue = (ticks: MarketDataTicks, tickType: TickOfTheApi): number | undefined => ticks.get(tickType)?.value;
