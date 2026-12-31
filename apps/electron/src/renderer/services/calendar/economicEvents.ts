import type { MarketEvent } from '@marketmind/types';
import { trpc } from '../trpc';
import { toDateKey } from './dateKey';

export const fetchEconomicEvents = async (startTime: number, endTime: number): Promise<MarketEvent[]> => {
  try {
    const events = await trpc.economicCalendar.getEvents.query({
      from: toDateKey(new Date(startTime)),
      to: toDateKey(new Date(endTime)),
    });

    return events.map(({ id, timestamp, icon, priority }) => ({
      id,
      type: 'economic_event',
      timestamp,
      icon,
      priority,
    }));
  } catch {
    return [];
  }
};
