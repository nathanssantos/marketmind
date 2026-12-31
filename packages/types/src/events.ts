type MarketEventType = 'market_open' | 'market_close' | 'economic_event';

export interface EventIcon {
  type: 'flag' | 'emoji';
  value: string;
}

type EventPriority = 'low' | 'medium' | 'high' | 'critical';

export interface MarketEvent {
  id: string;
  type: MarketEventType;
  timestamp: number;
  icon: EventIcon;
  priority: EventPriority;
  sessionId?: string;
}

export interface MarketSession {
  id: string;
  shortName: string;
  timezone: string;
  openTime: { hour: number; minute: number };
  closeTime: { hour: number; minute: number };
  tradingDays: number[];
  icon: EventIcon;
  enabled: boolean;
  color?: string;
}
