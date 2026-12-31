export interface SpotOrderParams {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'MARKET' | 'STOP_LOSS' | 'STOP_LOSS_LIMIT' | 'TAKE_PROFIT' | 'TAKE_PROFIT_LIMIT' | 'LIMIT_MAKER';
  quantity: number;
  price?: number;
  stopPrice?: number;
  timeInForce?: 'GTC' | 'IOC' | 'FOK';
}

export interface SpotOrderResult {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  price?: string;
  origQty?: string;
  executedQty?: string;
  timeInForce?: string;
  time?: number;
  updateTime?: number;
}

export interface CancelOrderResult {
  orderId: string;
  symbol: string;
  status: string;
}

export interface SpotAccountInfo {
  makerCommission: number;
  takerCommission: number;
  canTrade: boolean;
  balances: { asset: string; free: string; locked: string }[];
}

export interface SpotTradeFees {
  symbol: string;
  makerCommission: number;
  takerCommission: number;
}

export interface IExchangeSpotClient {
  submitOrder(params: SpotOrderParams): Promise<SpotOrderResult>;
  cancelOrder(symbol: string, orderId: string): Promise<CancelOrderResult>;
  getOpenOrders(symbol?: string): Promise<SpotOrderResult[]>;
  getAllOrders(symbol: string, limit?: number): Promise<SpotOrderResult[]>;
  getAccountInfo(): Promise<SpotAccountInfo>;
  getTradeFees(symbol?: string): Promise<SpotTradeFees[]>;
}
