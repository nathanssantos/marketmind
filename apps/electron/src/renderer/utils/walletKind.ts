import type { MarketType } from '@marketmind/types';

interface WalletKind {
  walletType?: string | null;
  marketType?: MarketType | null;
  exchange?: string | null;
}

export const isBinanceSpotAccount = (wallet: WalletKind | null | undefined): boolean =>
  wallet?.marketType === 'SPOT' && (wallet.walletType === 'live' || wallet.walletType === 'testnet') && wallet.exchange !== 'INTERACTIVE_BROKERS';
