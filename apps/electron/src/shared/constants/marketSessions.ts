import type { MarketSession } from '@marketmind/types';

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

type SharedTrading = Omit<MarketSession, 'id' | 'shortName' | 'enabled' | 'color'>;

const NEW_YORK_TRADING: SharedTrading = {
  timezone: 'America/New_York',
  openTime: { hour: 9, minute: 30 },
  closeTime: { hour: 16, minute: 0 },
  tradingDays: EVERY_DAY,
  icon: { type: 'flag', value: 'us' },
};

const MAINLAND_CHINA_TRADING: SharedTrading = {
  timezone: 'Asia/Shanghai',
  openTime: { hour: 9, minute: 30 },
  closeTime: { hour: 15, minute: 0 },
  tradingDays: EVERY_DAY,
  icon: { type: 'flag', value: 'cn' },
};

export const MARKET_SESSIONS: MarketSession[] = [
  {
    id: 'nyse',
    shortName: 'NYSE',
    ...NEW_YORK_TRADING,
    enabled: true,
    color: '#3B82F6',
  },
  {
    id: 'nasdaq',
    shortName: 'NASDAQ',
    ...NEW_YORK_TRADING,
    enabled: false,
    color: '#6366F1',
  },
  {
    id: 'tse',
    shortName: 'TSE',
    timezone: 'Asia/Tokyo',
    openTime: { hour: 9, minute: 0 },
    closeTime: { hour: 15, minute: 0 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'jp' },
    enabled: true,
    color: '#EF4444',
  },
  {
    id: 'sse',
    shortName: 'SSE',
    ...MAINLAND_CHINA_TRADING,
    enabled: true,
    color: '#F59E0B',
  },
  {
    id: 'szse',
    shortName: 'SZSE',
    ...MAINLAND_CHINA_TRADING,
    enabled: false,
    color: '#F97316',
  },
  {
    id: 'hkex',
    shortName: 'HKEX',
    timezone: 'Asia/Hong_Kong',
    openTime: { hour: 9, minute: 30 },
    closeTime: { hour: 16, minute: 0 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'hk' },
    enabled: false,
    color: '#EC4899',
  },
  {
    id: 'lse',
    shortName: 'LSE',
    timezone: 'Europe/London',
    openTime: { hour: 8, minute: 0 },
    closeTime: { hour: 16, minute: 30 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'gb' },
    enabled: true,
    color: '#8B5CF6',
  },
  {
    id: 'euronext',
    shortName: 'ENX',
    timezone: 'Europe/Paris',
    openTime: { hour: 9, minute: 0 },
    closeTime: { hour: 17, minute: 30 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'eu' },
    enabled: false,
    color: '#14B8A6',
  },
  {
    id: 'xetra',
    shortName: 'XETRA',
    timezone: 'Europe/Berlin',
    openTime: { hour: 9, minute: 0 },
    closeTime: { hour: 17, minute: 30 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'de' },
    enabled: false,
    color: '#0EA5E9',
  },
  {
    id: 'asx',
    shortName: 'ASX',
    timezone: 'Australia/Sydney',
    openTime: { hour: 10, minute: 0 },
    closeTime: { hour: 16, minute: 0 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'au' },
    enabled: true,
    color: '#10B981',
  },
  {
    id: 'bse',
    shortName: 'BSE',
    timezone: 'Asia/Kolkata',
    openTime: { hour: 9, minute: 15 },
    closeTime: { hour: 15, minute: 30 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'in' },
    enabled: false,
    color: '#84CC16',
  },
  {
    id: 'krx',
    shortName: 'KRX',
    timezone: 'Asia/Seoul',
    openTime: { hour: 9, minute: 0 },
    closeTime: { hour: 15, minute: 30 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'kr' },
    enabled: false,
    color: '#A855F7',
  },
  {
    id: 'b3',
    shortName: 'B3',
    timezone: 'America/Sao_Paulo',
    openTime: { hour: 10, minute: 0 },
    closeTime: { hour: 17, minute: 0 },
    tradingDays: EVERY_DAY,
    icon: { type: 'flag', value: 'br' },
    enabled: false,
    color: '#22D3EE',
  },
];

export const getEnabledSessions = (): MarketSession[] =>
  MARKET_SESSIONS.filter((session) => session.enabled);

export const getSessionById = (id: string): MarketSession | undefined =>
  MARKET_SESSIONS.find((session) => session.id === id);

