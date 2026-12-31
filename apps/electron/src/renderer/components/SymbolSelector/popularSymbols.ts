export interface SymbolInfo {
  symbol: string;
  displayName: string;
  baseAsset: string;
  quoteAsset: string;
  isCustom?: boolean;
}

export const POPULAR_CRYPTO_SYMBOLS: SymbolInfo[] = [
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

export const POPULAR_STOCK_SYMBOLS: SymbolInfo[] = [
  { symbol: 'AAPL', displayName: 'Apple Inc', baseAsset: 'AAPL', quoteAsset: 'USD' },
  { symbol: 'MSFT', displayName: 'Microsoft Corp', baseAsset: 'MSFT', quoteAsset: 'USD' },
  { symbol: 'GOOGL', displayName: 'Alphabet Inc', baseAsset: 'GOOGL', quoteAsset: 'USD' },
  { symbol: 'AMZN', displayName: 'Amazon.com Inc', baseAsset: 'AMZN', quoteAsset: 'USD' },
  { symbol: 'NVDA', displayName: 'NVIDIA Corp', baseAsset: 'NVDA', quoteAsset: 'USD' },
  { symbol: 'META', displayName: 'Meta Platforms Inc', baseAsset: 'META', quoteAsset: 'USD' },
  { symbol: 'TSLA', displayName: 'Tesla Inc', baseAsset: 'TSLA', quoteAsset: 'USD' },
  { symbol: 'JPM', displayName: 'JPMorgan Chase', baseAsset: 'JPM', quoteAsset: 'USD' },
  { symbol: 'V', displayName: 'Visa Inc', baseAsset: 'V', quoteAsset: 'USD' },
  { symbol: 'SPY', displayName: 'SPDR S&P 500 ETF', baseAsset: 'SPY', quoteAsset: 'USD' },
  { symbol: 'QQQ', displayName: 'Invesco QQQ Trust', baseAsset: 'QQQ', quoteAsset: 'USD' },
  { symbol: 'DIA', displayName: 'SPDR Dow Jones ETF', baseAsset: 'DIA', quoteAsset: 'USD' },
];
