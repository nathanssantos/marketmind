export interface SymbolInfo {
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteAsset: string;
  isCustom?: boolean;
}

export const POPULAR_SYMBOLS: SymbolInfo[] = [
  { symbol: 'BTCUSDT', displayName: 'Bitcoin / USDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
  { symbol: 'ETHUSDT', displayName: 'Ethereum / USDT', baseAsset: 'ETH', quoteAsset: 'USDT' },
  { symbol: 'XRPUSDT', displayName: 'XRP / USDT', baseAsset: 'XRP', quoteAsset: 'USDT' },
  { symbol: 'BNBUSDT', displayName: 'BNB / USDT', baseAsset: 'BNB', quoteAsset: 'USDT' },
  { symbol: 'SOLUSDT', displayName: 'Solana / USDT', baseAsset: 'SOL', quoteAsset: 'USDT' },
  { symbol: 'DOGEUSDT', displayName: 'Dogecoin / USDT', baseAsset: 'DOGE', quoteAsset: 'USDT' },
  { symbol: 'ADAUSDT', displayName: 'Cardano / USDT', baseAsset: 'ADA', quoteAsset: 'USDT' },
  { symbol: 'LINKUSDT', displayName: 'Chainlink / USDT', baseAsset: 'LINK', quoteAsset: 'USDT' },
  { symbol: 'AVAXUSDT', displayName: 'Avalanche / USDT', baseAsset: 'AVAX', quoteAsset: 'USDT' },
  { symbol: 'DOTUSDT', displayName: 'Polkadot / USDT', baseAsset: 'DOT', quoteAsset: 'USDT' },
  { symbol: 'NEARUSDT', displayName: 'NEAR Protocol / USDT', baseAsset: 'NEAR', quoteAsset: 'USDT' },
  { symbol: 'PENDLEUSDT', displayName: 'Pendle / USDT', baseAsset: 'PENDLE', quoteAsset: 'USDT' },
];
