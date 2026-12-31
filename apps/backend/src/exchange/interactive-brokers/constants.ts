import type { MarketHours } from '../types';

export const IB_PORTS = {
  TWS_LIVE: 7496,
  TWS_PAPER: 7497,
  GATEWAY_LIVE: 4001,
  GATEWAY_PAPER: 4002,
} as const;

export const IB_DEFAULT_HOST = '127.0.0.1';
export const IB_DEFAULT_CLIENT_ID = 1;
export const IB_CONNECTION_TIMEOUT_MS = 5000;
export const IB_RECONNECT_DELAY_MS = 5000;


export const IB_ACCOUNT_SUMMARY_TAGS = [
  'NetLiquidation',
  'BuyingPower',
  'AvailableFunds',
  'ExcessLiquidity',
  'InitMarginReq',
  'MaintMarginReq',
  'EquityWithLoanValue',
  'GrossPositionValue',
  'SMA',
  'Leverage',
  'Cushion',
  'DayTradesRemaining',
  'FullInitMarginReq',
  'FullMaintMarginReq',
  'FullAvailableFunds',
  'FullExcessLiquidity',
] as const;



export const IB_OPTIMAL_DURATION = {
  '1m': '1 D',
  '5m': '1 W',
  '15m': '2 W',
  '30m': '1 M',
  '1h': '1 M',
  '4h': '1 Y',
  '1d': '1 Y',
  '1w': '5 Y',
} as const;

export const US_STOCK_MARKET_HOURS: MarketHours = {
  timezone: 'America/New_York',
  is24h: false,
  sessions: [
    { open: '04:00', close: '09:30' },
    { open: '09:30', close: '16:00' },
    { open: '16:00', close: '20:00' },
  ],
};

export const US_MARKET_REGULAR_SESSION = {
  open: '09:30',
  close: '16:00',
} as const;

export const US_MARKET_EXTENDED_HOURS = {
  preMarket: { open: '04:00', close: '09:30' },
  afterHours: { open: '16:00', close: '20:00' },
} as const;

const NYSE_HOLIDAYS_2025 = [
  new Date('2025-01-01'),
  new Date('2025-01-20'),
  new Date('2025-02-17'),
  new Date('2025-04-18'),
  new Date('2025-05-26'),
  new Date('2025-06-19'),
  new Date('2025-07-04'),
  new Date('2025-09-01'),
  new Date('2025-11-27'),
  new Date('2025-12-25'),
] as const;

const NYSE_HOLIDAYS_2026 = [
  new Date('2026-01-01'),
  new Date('2026-01-19'),
  new Date('2026-02-16'),
  new Date('2026-04-03'),
  new Date('2026-05-25'),
  new Date('2026-06-19'),
  new Date('2026-07-03'),
  new Date('2026-09-07'),
  new Date('2026-11-26'),
  new Date('2026-12-25'),
] as const;

export const NYSE_HOLIDAYS = [...NYSE_HOLIDAYS_2025, ...NYSE_HOLIDAYS_2026];

const NYSE_EARLY_CLOSES_2025 = new Map([
  ['2025-07-03', '13:00'],
  ['2025-11-28', '13:00'],
  ['2025-12-24', '13:00'],
]);

const NYSE_EARLY_CLOSES_2026 = new Map([
  ['2026-07-02', '13:00'],
  ['2026-11-27', '13:00'],
  ['2026-12-24', '13:00'],
]);

export const NYSE_EARLY_CLOSES = new Map([
  ...NYSE_EARLY_CLOSES_2025,
  ...NYSE_EARLY_CLOSES_2026,
]);

export const IB_COMMISSION_RATES = {
  TIERED: {
    TIER_1: { maxShares: 300_000, rate: 0.0035, minCommission: 0.35 },
    TIER_2: { maxShares: 3_000_000, rate: 0.002 },
    TIER_3: { maxShares: 20_000_000, rate: 0.0015 },
    TIER_4: { rate: 0.0005 },
  },
  LITE: {
    US_STOCKS: 0,
  },
} as const;

