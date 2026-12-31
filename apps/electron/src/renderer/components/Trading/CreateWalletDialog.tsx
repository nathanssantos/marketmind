import { Flex, Stack, Text } from '@chakra-ui/react';
import { Callout, Field, FormDialog, Input, Link, NumberInput, Select } from '@renderer/components/ui';
import { CURRENCY_SYMBOLS, DEFAULT_CURRENCY, SELECTABLE_CURRENCIES, type DialogControlProps, type MarketType, type WalletCurrency } from '@marketmind/types';
import { useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuExternalLink } from 'react-icons/lu';

const CURRENCY_SELECT_OPTIONS = SELECTABLE_CURRENCIES.map((c) => ({
  value: c,
  label: c === CURRENCY_SYMBOLS[c] ? c : `${c} (${CURRENCY_SYMBOLS[c]})`,
}));

type WalletType = 'paper' | 'testnet' | 'live';

const DEFAULT_MARKET_TYPE: MarketType = 'FUTURES';
const DEFAULT_INITIAL_BALANCE = '10000';
const NEW_KEY = 'new-key';
const NO_WALLETS_WITH_KEY: WalletWithKey[] = [];

export interface WalletWithKey {
  id: string;
  name: string;
  walletType: 'testnet' | 'live';
  marketType: MarketType;
}

interface CreateWalletDialogProps extends DialogControlProps {
  onCreate: (params: {
    name: string;
    initialBalance: number;
    currency: WalletCurrency;
    marketType: MarketType;
  }) => void;
  onCreateReal?: (params: {
    name: string;
    apiKey: string;
    apiSecret: string;
    walletType: 'testnet' | 'live';
    marketType: MarketType;
  }) => Promise<void>;
  onCreateWithKeyOf?: (params: { sourceWalletId: string; name: string; marketType: MarketType }) => Promise<void>;
  walletsWithKey?: WalletWithKey[];
  isCreating?: boolean;
}

export const CreateWalletDialog = ({ isOpen, onClose, onCreate, onCreateReal, onCreateWithKeyOf, walletsWithKey = NO_WALLETS_WITH_KEY, isCreating = false }: CreateWalletDialogProps): ReactElement => {
  const { t } = useTranslation();
  const [walletType, setWalletType] = useState<WalletType>('paper');
  const [marketType, setMarketType] = useState<MarketType>(DEFAULT_MARKET_TYPE);
  const [name, setName] = useState('');
  const [initialBalance, setInitialBalance] = useState(DEFAULT_INITIAL_BALANCE);
  const [currency, setCurrency] = useState<WalletCurrency>(DEFAULT_CURRENCY);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [keySource, setKeySource] = useState(NEW_KEY);
  const [error, setError] = useState<string | null>(null);

  const isSubmitting = useRef(false);
  const keyOwners = onCreateWithKeyOf
    ? walletsWithKey.filter((wallet) => wallet.walletType === walletType && wallet.marketType !== marketType)
    : NO_WALLETS_WITH_KEY;
  const keyOwner = keyOwners.find(({ id }) => id === keySource);

  const submitRealWallet = async (submit: () => Promise<void>): Promise<void> => {
    if (isSubmitting.current) return;
    isSubmitting.current = true;
    try {
      await submit();
      resetForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('trading.wallets.createFailed'));
    } finally {
      isSubmitting.current = false;
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (!name.trim()) return;
    setError(null);

    if (walletType === 'paper') {
      const balance = parseFloat(initialBalance);
      if (isNaN(balance) || balance <= 0) return;
      onCreate({ name: name.trim(), initialBalance: balance, currency, marketType });
      resetForm();
      onClose();
    } else {
      if (keyOwner && onCreateWithKeyOf) {
        await submitRealWallet(() => onCreateWithKeyOf({ sourceWalletId: keyOwner.id, name: name.trim(), marketType }));
        return;
      }

      if (!apiKey.trim() || !apiSecret.trim()) {
        setError(t('trading.wallets.apiKeysRequired'));
        return;
      }

      if (!onCreateReal) {
        setError(t('trading.wallets.realCreationUnavailable'));
        return;
      }

      await submitRealWallet(() => onCreateReal({
        name: name.trim(),
        apiKey: apiKey.trim(),
        apiSecret: apiSecret.trim(),
        walletType,
        marketType,
      }));
    }
  };

  const resetForm = (): void => {
    setName('');
    setInitialBalance(DEFAULT_INITIAL_BALANCE);
    setCurrency(DEFAULT_CURRENCY);
    setApiKey('');
    setApiSecret('');
    setKeySource(NEW_KEY);
    setWalletType('paper');
    setMarketType(DEFAULT_MARKET_TYPE);
    setError(null);
  };

  const handleClose = (): void => {
    resetForm();
    onClose();
  };

  const isComplete = (): boolean => {
    if (!name.trim()) return false;
    if (walletType === 'paper') return parseFloat(initialBalance) > 0;
    return keyOwner !== undefined || (apiKey.trim() !== '' && apiSecret.trim() !== '');
  };

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={handleClose}
      title={t('trading.wallets.createTitle')}
      onSubmit={() => { void handleSubmit(); }}
      submitLabel={t('trading.wallets.create')}
      submitColorPalette={walletType === 'live' ? 'red' : 'blue'}
      submitDisabled={!isComplete()}
      isLoading={isCreating}
    >
      <Stack gap={3}>
        <Field label={t('trading.wallets.walletType')}>
          <Select
            size="xs"
            value={walletType}
            onChange={(value) => setWalletType(value as WalletType)}
            options={[
              { value: 'paper', label: t('trading.wallets.paper') },
              { value: 'testnet', label: t('trading.wallets.testnet') },
              { value: 'live', label: t('trading.wallets.live') },
            ]}
          />
        </Field>

        <Field label={t('trading.wallets.marketType')}>
          <Select
            size="xs"
            value={marketType}
            onChange={(value) => setMarketType(value as MarketType)}
            options={[
              { value: 'FUTURES', label: t('trading.wallets.marketFutures') },
              { value: 'SPOT', label: t('trading.wallets.marketSpot') },
            ]}
          />
        </Field>

        {walletType === 'testnet' && (
          <Callout tone="info" title={t('trading.wallets.testnetInfo')} compact>
            <Text mb={1}>{t('trading.wallets.testnetDescription')}</Text>
            <Flex gap={3}>
              <Link href="https://testnet.binance.vision/" target="_blank" color="blue.fg" fontSize="2xs">
                Spot Testnet <LuExternalLink style={{ display: 'inline' }} />
              </Link>
              <Link href="https://testnet.binancefuture.com/" target="_blank" color="blue.fg" fontSize="2xs">
                Futures Testnet <LuExternalLink style={{ display: 'inline' }} />
              </Link>
            </Flex>
          </Callout>
        )}

        {walletType === 'live' && (
          <Callout tone="warning" title={t('trading.wallets.liveWarning')} compact>
            {t('trading.wallets.liveDescription')}
          </Callout>
        )}

        <Field label={t('trading.wallets.name')}>
          <Input
            size="xs"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('trading.wallets.namePlaceholder')}
          />
        </Field>

        {walletType === 'paper' && (
          <>
            <Field label={t('trading.wallets.initialBalance')}>
              <NumberInput
                size="xs"
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
                min={1}
                step={100}
              />
            </Field>

            <Field label={t('trading.wallets.currency')}>
              <Select
                size="xs"
                value={currency}
                onChange={(value) => setCurrency(value as WalletCurrency)}
                options={CURRENCY_SELECT_OPTIONS}
              />
            </Field>
          </>
        )}

        {keyOwners.length > 0 && (
          <Field label={t('trading.wallets.keySource')}>
            <Select
              size="xs"
              value={keyOwner?.id ?? NEW_KEY}
              onChange={setKeySource}
              options={[
                { value: NEW_KEY, label: t('trading.wallets.newKey') },
                ...keyOwners.map((wallet) => ({ value: wallet.id, label: t('trading.wallets.sameKeyAs', { name: wallet.name }) })),
              ]}
            />
          </Field>
        )}

        {walletType !== 'paper' && !keyOwner && (
          <>
            <Field label="API Key">
              <Input
                size="xs"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Enter your Binance API Key"
                fontFamily="mono"
              />
            </Field>

            <Field label="API Secret">
              <Input
                size="xs"
                type="password"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                placeholder="Enter your Binance API Secret"
                fontFamily="mono"
              />
            </Field>
          </>
        )}

        {error && (
          <Callout tone="danger" compact>
            {error}
          </Callout>
        )}
      </Stack>
    </FormDialog>
  );
};
