import type { ExchangeId, MarketType } from '@marketmind/types';
import type { BackendWallet } from '@renderer/hooks/useBackendWallet';
import { walletAmountsOf, type WalletAmounts } from '@renderer/utils/walletAmounts';
import type { WalletWithKey } from './CreateWalletDialog';

const DEFAULT_EXCHANGE: ExchangeId = 'BINANCE';

export interface WalletView extends WalletAmounts {
  id: string;
  name: string;
  walletType: 'paper' | 'testnet' | 'live';
  marketType: MarketType | null;
  exchange: ExchangeId;
}

const exchangeOf = ({ exchange }: Pick<BackendWallet, 'exchange'>): ExchangeId => (exchange as ExchangeId | null) ?? DEFAULT_EXCHANGE;

export const walletViewOf = (wallet: BackendWallet): WalletView => ({
  ...walletAmountsOf(wallet),
  id: wallet.id,
  name: wallet.name,
  walletType: wallet.walletType ?? 'paper',
  marketType: wallet.marketType,
  exchange: exchangeOf(wallet),
});

export const binanceWalletsWithKey = (wallets: BackendWallet[]): WalletWithKey[] =>
  wallets.flatMap((wallet) => {
    const { id, name, walletType, marketType } = wallet;
    if (!walletType || walletType === 'paper' || !marketType || exchangeOf(wallet) !== 'BINANCE') return [];
    return [{ id, name, walletType, marketType }];
  });
