import { CURRENCY_SYMBOLS, SELECTABLE_CURRENCIES, type WalletCurrency } from '@marketmind/types';
import { Field, NumberInput, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { CreateWalletForm } from './useCreateWalletForm';

const CURRENCY_OPTIONS = SELECTABLE_CURRENCIES.map((currency) => ({
  value: currency,
  label: currency === CURRENCY_SYMBOLS[currency] ? currency : `${currency} (${CURRENCY_SYMBOLS[currency]})`,
}));

export const WalletFundsFields = ({ form, change }: Pick<CreateWalletForm, 'form' | 'change'>): ReactElement => {
  const { t } = useTranslation();

  return (
    <>
      <Field label={t('trading.wallets.initialBalance')}>
        <NumberInput
          size="xs"
          value={form.initialBalance}
          onChange={(e) => change({ initialBalance: e.target.value })}
          min={1}
          step={100}
        />
      </Field>

      <Field label={t('trading.wallets.currency')}>
        <Select
          size="xs"
          value={form.currency}
          onChange={(value) => change({ currency: value as WalletCurrency })}
          options={CURRENCY_OPTIONS}
        />
      </Field>
    </>
  );
};
