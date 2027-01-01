export interface MarketEvent {
  type: 'market_open' | 'market_close';
  timestamp: number;
  flag: string;
  sessionId: string;
}

export interface MarketSession {
  id: string;
  shortName: string;
  timezone: string;
  openTime: { hour: number; minute: number };
  closeTime: { hour: number; minute: number };
  tradingDays: number[];
  flag: string;
  enabled: boolean;
  color?: string;
}
