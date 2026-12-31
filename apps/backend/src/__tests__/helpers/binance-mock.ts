import type { PositionSide } from '@marketmind/types';







export const createFuturesOrderUpdateEvent = (options: {
  symbol?: string;
  orderId?: number;
  status?: string;
  execType?: string;
  side?: 'BUY' | 'SELL';
  positionSide?: PositionSide | 'BOTH';
  avgPrice?: string;
  lastFilledPrice?: string;
  executedQty?: string;
  realizedProfit?: string;
}) => ({
  e: 'ORDER_TRADE_UPDATE',
  E: Date.now(),
  T: Date.now(),
  o: {
    s: options.symbol || 'BTCUSDT',
    c: 'client-order-id',
    S: options.side || 'BUY',
    o: 'LIMIT',
    f: 'GTC',
    q: '0.1',
    p: '50000',
    ap: options.avgPrice || '50000',
    sp: '49000',
    x: options.execType || 'TRADE',
    X: options.status || 'FILLED',
    i: options.orderId || 123456789,
    l: '0.1',
    z: options.executedQty || '0.1',
    L: options.lastFilledPrice || '50000',
    n: '0.5',
    N: 'USDT',
    T: Date.now(),
    t: 123456,
    rp: options.realizedProfit || '0',
    ps: options.positionSide || 'BOTH',
  },
});

export const createFuturesAccountUpdateEvent = (options: {
  reason?: string;
  balances?: Array<{ asset: string; walletBalance: string; crossWalletBalance: string; balanceChange: string }>;
  positions?: Array<{
    symbol: string;
    positionAmount: string;
    entryPrice: string;
    cumulativeRealized: string;
    unrealizedPnL: string;
    marginType: string;
    isolatedWallet: string;
    positionSide: string;
  }>;
}) => ({
  e: 'ACCOUNT_UPDATE',
  E: Date.now(),
  T: Date.now(),
  a: {
    m: options.reason || 'ORDER',
    B: (options.balances || [{ asset: 'USDT', walletBalance: '10000', crossWalletBalance: '10000', balanceChange: '0' }]).map(b => ({
      a: b.asset,
      wb: b.walletBalance,
      cw: b.crossWalletBalance,
      bc: b.balanceChange,
    })),
    P: (options.positions || []).map(p => ({
      s: p.symbol,
      pa: p.positionAmount,
      ep: p.entryPrice,
      cr: p.cumulativeRealized,
      up: p.unrealizedPnL,
      mt: p.marginType,
      iw: p.isolatedWallet,
      ps: p.positionSide,
    })),
  },
});

export const createFuturesMarginCallEvent = (options: {
  crossWalletBalance?: string;
  positions?: Array<{
    symbol: string;
    positionSide: string;
    positionAmount: string;
    marginType: string;
    isolatedWallet: string;
    markPrice: string;
    unrealizedPnL: string;
    maintenanceMargin: string;
  }>;
}) => ({
  e: 'MARGIN_CALL',
  E: Date.now(),
  cw: options.crossWalletBalance || '100',
  p: (options.positions || [{
    symbol: 'BTCUSDT',
    positionSide: 'BOTH',
    positionAmount: '0.1',
    marginType: 'ISOLATED',
    isolatedWallet: '100',
    markPrice: '50000',
    unrealizedPnL: '-50',
    maintenanceMargin: '25',
  }]).map(p => ({
    s: p.symbol,
    ps: p.positionSide,
    pa: p.positionAmount,
    mt: p.marginType,
    iw: p.isolatedWallet,
    mp: p.markPrice,
    up: p.unrealizedPnL,
    mm: p.maintenanceMargin,
  })),
});

export const createFuturesConfigUpdateEvent = (options: {
  symbol?: string;
  leverage?: number;
  multiAssetMode?: boolean;
}) => ({
  e: 'ACCOUNT_CONFIG_UPDATE',
  E: Date.now(),
  T: Date.now(),
  ...(options.symbol && options.leverage !== undefined ? {
    ac: {
      s: options.symbol,
      l: options.leverage,
    },
  } : {}),
  ...(options.multiAssetMode !== undefined ? {
    ai: {
      j: options.multiAssetMode,
    },
  } : {}),
});


export const createFuturesAlgoUpdateEvent = (options: {
  symbol?: string;
  algoId?: number;
  status?: 'NEW' | 'TRIGGERED' | 'TRIGGERING' | 'CANCELLED' | 'REJECTED' | 'EXPIRED';
  orderType?: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET' | 'TRAILING_STOP_MARKET';
  side?: 'BUY' | 'SELL';
  positionSide?: PositionSide | 'BOTH';
  triggerPrice?: string;
}) => ({
  e: 'ALGO_UPDATE',
  E: Date.now(),
  T: Date.now(),
  o: {
    s: options.symbol || 'BTCUSDT',
    aid: options.algoId || 123456789,
    X: options.status || 'TRIGGERED',
    o: options.orderType || 'STOP_MARKET',
    S: options.side || 'SELL',
    ps: options.positionSide || 'BOTH',
    tp: options.triggerPrice || '49000',
    q: '0.1',
    ap: '0',
    cp: options.triggerPrice || '49000',
  },
});

export const createFuturesConditionalOrderRejectEvent = (options: {
  symbol?: string;
  orderId?: number;
  reason?: string;
}) => ({
  e: 'CONDITIONAL_ORDER_TRIGGER_REJECT',
  E: Date.now(),
  T: Date.now(),
  or: {
    s: options.symbol || 'BTCUSDT',
    i: options.orderId || 123456789,
    r: options.reason || 'PRICE_NOT_MET',
  },
});
