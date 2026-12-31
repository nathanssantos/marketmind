
export type AssetClass = 'CRYPTO' | 'STOCKS';

export const EXCHANGE_IDS = ['BINANCE', 'INTERACTIVE_BROKERS'] as const;
export type ExchangeId = (typeof EXCHANGE_IDS)[number];

export type WalletType = 'live' | 'testnet' | 'paper';













