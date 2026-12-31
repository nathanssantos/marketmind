import type { MarketType } from '@marketmind/types';
import type { BackendWallet } from '@renderer/hooks/useBackendWallet';
import { walletAmountsOf, type WalletAmounts } from '@renderer/utils/walletAmounts';
import type { WalletWithKey } from './useCreateWalletForm';

export interface WalletView extends WalletAmounts {
  id: string;
  name: string;
  walletType: 'paper' | 'testnet' | 'live';
  marketType: MarketType | null;
}

export const walletViewOf = (wallet: BackendWallet): WalletView => ({
  ...walletAmountsOf(wallet),
  id: wallet.id,
  name: wallet.name,
  walletType: wallet.walletType ?? 'paper',
  marketType: wallet.marketType,
});

export const walletsWithBinanceKey = (wallets: BackendWallet[]): WalletWithKey[] =>
  wallets.flatMap(({ id, name, walletType, marketType }) =>
    !walletType || walletType === 'paper' || !marketType ? [] : [{ id, name, walletType, marketType }],
  );
