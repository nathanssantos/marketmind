import { DEFAULT_CURRENCY, type MarketType, type WalletCurrency } from '@marketmind/types';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export type WalletType = 'paper' | 'testnet' | 'live';

export interface WalletWithKey {
  id: string;
  name: string;
  walletType: 'testnet' | 'live';
  marketType: MarketType;
}

interface WalletForm {
  walletType: WalletType;
  marketType: MarketType;
  name: string;
  initialBalance: string;
  currency: WalletCurrency;
  apiKey: string;
  apiSecret: string;
  keyOwnerId: string | null;
}

export interface WalletCreation {
  onCreate: (params: {
    name: string;
    initialBalance: number;
    currency: WalletCurrency;
    marketType: MarketType;
  }) => void;
  onCreateReal: (params: {
    name: string;
    apiKey: string;
    apiSecret: string;
    walletType: 'testnet' | 'live';
    marketType: MarketType;
  }) => Promise<void>;
  onCreateWithKeyOf?: (params: { sourceWalletId: string; name: string; marketType: MarketType }) => Promise<void>;
  walletsWithKey?: WalletWithKey[];
}

interface CreateWalletFormOptions extends WalletCreation {
  onClose: () => void;
}

export interface CreateWalletForm {
  form: WalletForm;
  change: (changes: Partial<WalletForm>) => void;
  keyOwners: WalletWithKey[];
  keyOwner: WalletWithKey | undefined;
  error: string | null;
  isComplete: boolean;
  submit: () => Promise<void>;
  close: () => void;
}

const EMPTY_FORM: WalletForm = {
  walletType: 'paper',
  marketType: 'FUTURES',
  name: '',
  initialBalance: '10000',
  currency: DEFAULT_CURRENCY,
  apiKey: '',
  apiSecret: '',
  keyOwnerId: null,
};

export const useCreateWalletForm = ({
  onClose,
  onCreate,
  onCreateReal,
  onCreateWithKeyOf,
  walletsWithKey = [],
}: CreateWalletFormOptions): CreateWalletForm => {
  const { t } = useTranslation();
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const isSubmitting = useRef(false);

  const { walletType, marketType, currency } = form;
  const name = form.name.trim();
  const apiKey = form.apiKey.trim();
  const apiSecret = form.apiSecret.trim();
  const initialBalance = parseFloat(form.initialBalance);

  const keyOwners = onCreateWithKeyOf
    ? walletsWithKey.filter((wallet) => wallet.walletType === walletType && wallet.marketType !== marketType)
    : [];
  const keyOwner = keyOwners.find(({ id }) => id === form.keyOwnerId);
  const hasKey = keyOwner !== undefined || (apiKey !== '' && apiSecret !== '');
  const isComplete = name !== '' && (walletType === 'paper' ? initialBalance > 0 : hasKey);

  const close = (): void => {
    setForm(EMPTY_FORM);
    setError(null);
    onClose();
  };

  const createRealWallet = async (realWalletType: 'testnet' | 'live'): Promise<void> => {
    if (keyOwner && onCreateWithKeyOf) await onCreateWithKeyOf({ sourceWalletId: keyOwner.id, name, marketType });
    else await onCreateReal({ name, apiKey, apiSecret, walletType: realWalletType, marketType });
  };

  const submit = async (): Promise<void> => {
    if (!isComplete || isSubmitting.current) return;
    setError(null);

    if (walletType === 'paper') {
      onCreate({ name, initialBalance, currency, marketType });
      close();
      return;
    }

    isSubmitting.current = true;
    try {
      await createRealWallet(walletType);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('trading.wallets.createFailed'));
    } finally {
      isSubmitting.current = false;
    }
  };

  return {
    form,
    change: (changes) => setForm((current) => ({ ...current, ...changes })),
    keyOwners,
    keyOwner,
    error,
    isComplete,
    submit,
    close,
  };
};
