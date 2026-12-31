
export interface IBConnectionConfig {
  host: string;
  port: number;
  clientId: number;
  connectionTimeout?: number;
}

export interface IBConnectionState {
  connected: boolean;
  connecting: boolean;
  reconnecting: boolean;
  lastError?: Error;
  connectionTime?: Date;
  serverVersion?: number;
}



export interface IBAccountSummary {
  netLiquidation: number;
  buyingPower: number;
  availableFunds: number;
  excessLiquidity: number;
  initMarginReq: number;
  maintMarginReq: number;
  equityWithLoanValue: number;
  grossPositionValue: number;
  sma: number;
  leverage: number;
  cushion: number;
  dayTradesRemaining: number;
  fullInitMarginReq: number;
  fullMaintMarginReq: number;
  fullAvailableFunds: number;
  fullExcessLiquidity: number;
}

export type ShortDifficulty = 'easy' | 'hard' | 'unavailable';

export interface ShortabilityInfo {
  symbol: string;
  available: boolean;
  difficulty: ShortDifficulty;
  sharesAvailable: number;
  borrowFeeRate?: number;
  rebateRate?: number;
}



export interface MarketSession {
  name: string;
  open: string;
  close: string;
  isCore: boolean;
}

export interface MarketCalendar {
  timezone: string;
  sessions: MarketSession[];
  holidays: Date[];
  earlyCloses: Map<string, string>;
}

export interface IBSymbolSearchResult {
  conId: number;
  symbol: string;
  secType: string;
  primaryExchange: string;
  currency: string;
  derivativeSecTypes?: string[];
  description?: string;
}

export interface IBPriceData {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  bidSize: number;
  askSize: number;
  lastSize: number;
  volume: number;
  close: number;
  open: number;
  high: number;
  low: number;
}
