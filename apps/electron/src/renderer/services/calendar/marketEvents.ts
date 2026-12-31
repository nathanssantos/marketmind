import type { MarketEvent } from '@marketmind/types';
import { fetchEconomicEvents } from './economicEvents';
import { listMarketSessionEvents } from './marketSessionEvents';

const withoutRepeatedIds = (events: MarketEvent[]): MarketEvent[] => {
  const seen = new Set<string>();
  return events.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};

export const loadMarketEvents = async (startTime: number, endTime: number): Promise<MarketEvent[]> => {
  const events = [...listMarketSessionEvents(startTime, endTime), ...await fetchEconomicEvents(startTime, endTime)];
  events.sort((a, b) => a.timestamp - b.timestamp);
  return withoutRepeatedIds(events);
};
