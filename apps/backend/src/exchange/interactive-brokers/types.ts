import type { SecType } from '@stoqey/ib';
import type { IB_ORDER_TYPES, IB_ORDER_ACTIONS, IB_TIME_IN_FORCE } from './constants';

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

type IBOrderType = (typeof IB_ORDER_TYPES)[keyof typeof IB_ORDER_TYPES];
type IBOrderAction = (typeof IB_ORDER_ACTIONS)[keyof typeof IB_ORDER_ACTIONS];
type IBTimeInForce = (typeof IB_TIME_IN_FORCE)[keyof typeof IB_TIME_IN_FORCE];

export interface IBStockContract {
  symbol: string;
  secType: SecType;
  exchange: string;
  primaryExchange?: string;
  currency: string;
  conId?: number;
}

export interface IBOrderParams {
  contract: IBStockContract;
  action: IBOrderAction;
  orderType: IBOrderType;
  totalQuantity: number;
  lmtPrice?: number;
  auxPrice?: number;
  tif?: IBTimeInForce;
  outsideRth?: boolean;
  trailingPercent?: number;
  trailStopPrice?: number;
  whatIf?: boolean;
  ocaGroup?: string;
  ocaType?: number;
  parentId?: number;
  transmit?: boolean;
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

type GapType =
  | 'OVERNIGHT'
  | 'WEEKEND'
  | 'HOLIDAY'
  | 'EARLY_CLOSE'
  | 'UNEXPECTED';

export interface GapInfo {
  type: GapType;
  start: Date;
  end: Date;
  durationMs: number;
  expectedKlines: number;
  isLegitimate: boolean;
}

export interface MarginSafetyConfig {
  minCushion: number;
  maxLeverage: number;
  warnDayTradesRemaining: number;
  blockWhenMarginCall: boolean;
}

export interface MarginValidationResult {
  safe: boolean;
  issues: string[];
  canTrade: boolean;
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
