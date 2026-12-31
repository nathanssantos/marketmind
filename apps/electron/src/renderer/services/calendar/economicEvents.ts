import type { MarketEvent } from '@marketmind/types';
import { trpc } from '../trpc';
import { toDateKey } from './dateKey';

export const fetchEconomicEvents = async (startTime: number, endTime: number): Promise<MarketEvent[]> => {
  try {
    const events = await trpc.economicCalendar.getEvents.query({
      from: toDateKey(new Date(startTime)),
      to: toDateKey(new Date(endTime)),
    });

    return events.map(({ id, timestamp, event, icon, priority, country, actual, estimate, previous, unit, impact }) => ({
      id,
      type: 'economic_event',
      timestamp,
      title: event,
      icon,
      priority,
      source: 'economic-calendar',
      metadata: { country, actual, estimate, previous, unit, impact },
    }));
  } catch {
    return [];
  }
};
