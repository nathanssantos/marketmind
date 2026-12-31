import { logger } from '../../logging/logger';

export const log = (message: string, data?: Record<string, unknown>): void => {
  if (data) logger.info(data, `[Auto-Trading] ${message}`);
  else logger.info(`[Auto-Trading] ${message}`);
};

export const logApiTable = (endpoint: string, rows: [string, string | number][]): void => {
  const fields = rows.map(([key, value]) => `${key}=${value}`).join(' · ');
  logger.info(`[API] ${endpoint} · ${fields}`);
};

export const signedPercent = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;

const MARKS: Partial<Record<string, string>> = {
  BULLISH: '✓',
  BEARISH: '✗',
  BUYING: '▲',
  SELLING: '▼',
  increasing: '▲',
  decreasing: '▼',
  ALT_SEASON: '>',
  BTC_SEASON: '#',
};

export const marked = (state: string, otherMark = '·'): string => `${MARKS[state] ?? otherMark} ${state}`;
