import type { PositionSide } from './direction';
import type { ExchangeId } from './market';
import type { MarketType } from './futures';

export type OrderSide = 'BUY' | 'SELL';

export type OrderType =
  | 'LIMIT'
  | 'MARKET'
  | 'STOP_LOSS'
  | 'STOP_LOSS_LIMIT'
  | 'TAKE_PROFIT'
  | 'TAKE_PROFIT_LIMIT'
  | 'LIMIT_MAKER';

export type OrderStatus =
  | 'NEW'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELED'
  | 'PENDING_CANCEL'
  | 'REJECTED'
  | 'EXPIRED'
  | 'EXPIRED_IN_MATCH'
  | 'PENDING_NEW';

export type TimeInForce = 'GTC' | 'IOC' | 'FOK';

export type WalletCurrency = 'USD' | 'USDT' | 'BRL' | 'EUR' | 'BTC' | 'ETH';

export const CURRENCY_SYMBOLS: Record<WalletCurrency, string> = {
  USD: '$',
  USDT: '$',
  BRL: 'R$',
  EUR: '€',
  BTC: '₿',
  ETH: 'Ξ',
};

export const DEFAULT_CURRENCY: WalletCurrency = 'USDT';

export interface Order {
  symbol: string;
  orderId: string;
  orderListId: string;
  clientOrderId: string;
  price: string;
  origQty: string;
  executedQty: string;
  cummulativeQuoteQty: string;
  status: OrderStatus;
  timeInForce: TimeInForce;
  type: OrderType;
  side: OrderSide;
  stopPrice?: string;
  icebergQty?: string;
  time: number;
  updateTime: number;
  isWorking: boolean;
  origQuoteOrderQty: string;
  workingTime?: number;
  selfTradePreventionMode?: string;
  
  walletId?: string;
  setupId?: string;
  setupType?: string;
  setupDirection?: PositionSide;
  setupConfidence?: number;
  entryFee?: string;
  exitFee?: string;
  totalFees?: string;
  netPnl?: string;
  netPnlPercent?: string;
  pnl?: string;
  pnlPercent?: string;
  
  id?: string;
  createdAt?: Date;
  filledAt?: Date;
  closedAt?: Date;
  expirationDate?: Date;
  expiresAt?: number;
  currentPrice?: number;
  exitPrice?: number;
  accumulatedFunding?: string;
  entryPrice?: number;
  quantity?: number;
  orderDirection?: 'long' | 'short';
  commission?: number;
  commissionRate?: number;
  stopLoss?: number;
  takeProfit?: number;

  isAutoTrade?: boolean;
  mlConfidence?: number;
  marketType?: MarketType;
  breakevenPrice?: number;
}

interface Balance {
  asset: string;
  free: string;
  locked: string;
}

interface Account {
  makerCommission: number;
  takerCommission: number;
  buyerCommission: number;
  sellerCommission: number;
  commissionRates: {
    maker: string;
    taker: string;
    buyer: string;
    seller: string;
  };
  canTrade: boolean;
  canWithdraw: boolean;
  canDeposit: boolean;
  brokered: boolean;
  requireSelfTradePrevention: boolean;
  preventSor: boolean;
  updateTime: number;
  accountType: 'SPOT' | 'MARGIN' | 'FUTURES';
  balances: Balance[];
  permissions: string[];
  uid?: number;
}

export interface Wallet extends Account {
  id: string;
  name: string;
  balance: number;
  initialBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
  currency: WalletCurrency;
  exchange?: ExchangeId;
  createdAt: number | Date;
  performance: WalletPerformancePoint[];
}

interface WalletPerformancePoint {
  openTime: number | Date;
  balance: number;
  pnl: number;
  pnlPercent: number;
}

