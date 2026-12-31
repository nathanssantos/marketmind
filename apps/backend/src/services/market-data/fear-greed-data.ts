import { TIME_MS } from '../../constants';
import { logger } from '../../logging/logger';
import { SimpleCache } from '../../utils/cache';

interface FearGreedData {
  value: number;
  valueClassification: 'Extreme Fear' | 'Fear' | 'Neutral' | 'Greed' | 'Extreme Greed';
  timestamp: number;
  timeUntilUpdate: string;
}

interface FearGreedResult {
  current: FearGreedData | null;
  yesterday: FearGreedData | null;
  lastWeek: FearGreedData | null;
  lastMonth: FearGreedData | null;
  history: FearGreedData[];
}

interface FearGreedEntry {
  value: string;
  value_classification: string;
  timestamp: string;
  time_until_update?: string;
}

const DAILY_ENTRIES_URL = 'https://api.alternative.me/fng/?limit=31';
const CACHE_MINUTES = 5;
const DAYS_AGO = { YESTERDAY: 1, LAST_WEEK: 7, LAST_MONTH: 30 } as const;

const readEntry = (entry: FearGreedEntry): FearGreedData => ({
  value: parseInt(entry.value, 10),
  valueClassification: entry.value_classification as FearGreedData['valueClassification'],
  timestamp: parseInt(entry.timestamp, 10) * TIME_MS.SECOND,
  timeUntilUpdate: entry.time_until_update ?? '',
});

const EMPTY_RESULT: FearGreedResult = { current: null, yesterday: null, lastWeek: null, lastMonth: null, history: [] };

class FearGreedDataService {
  private readonly cache = new SimpleCache<FearGreedResult>(CACHE_MINUTES * TIME_MS.MINUTE);

  async getFearGreedIndex(): Promise<FearGreedResult> {
    const cached = this.cache.get();
    if (cached) return cached;

    try {
      const response = await fetch(DAILY_ENTRIES_URL, { headers: { Accept: 'application/json' } });

      if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch Fear & Greed Index');
        return EMPTY_RESULT;
      }

      const { data } = await response.json() as { data?: FearGreedEntry[] };
      if (!data || data.length === 0) {
        logger.warn('Invalid Fear & Greed response format');
        return EMPTY_RESULT;
      }

      const newestFirst = data.map(readEntry);
      const result: FearGreedResult = {
        current: newestFirst[0] ?? null,
        yesterday: newestFirst[DAYS_AGO.YESTERDAY] ?? null,
        lastWeek: newestFirst[DAYS_AGO.LAST_WEEK] ?? null,
        lastMonth: newestFirst[DAYS_AGO.LAST_MONTH] ?? null,
        history: [...newestFirst].reverse(),
      };
      this.cache.set(result);
      return result;
    } catch (error) {
      logger.error({ error }, 'Error fetching Fear & Greed Index');
      return EMPTY_RESULT;
    }
  }
}

let fearGreedDataService: FearGreedDataService | null = null;

export const getFearGreedDataService = (): FearGreedDataService => {
  fearGreedDataService ??= new FearGreedDataService();
  return fearGreedDataService;
};
