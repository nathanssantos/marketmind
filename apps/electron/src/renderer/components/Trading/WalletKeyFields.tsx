import { Field, Input, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { CreateWalletForm } from './useCreateWalletForm';

const NEW_KEY = 'new-key';

type WalletKeyFieldsProps = Pick<CreateWalletForm, 'form' | 'change' | 'keyOwners' | 'keyOwner'>;

export const WalletKeyFields = ({ form, change, keyOwners, keyOwner }: WalletKeyFieldsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <>
      {keyOwners.length > 0 && (
        <Field label={t('trading.wallets.keySource')}>
          <Select
            size="xs"
            value={keyOwner?.id ?? NEW_KEY}
            onChange={(keyOwnerId) => change({ keyOwnerId })}
            options={[
              { value: NEW_KEY, label: t('trading.wallets.newKey') },
              ...keyOwners.map(({ id, name }) => ({ value: id, label: t('trading.wallets.sameKeyAs', { name }) })),
            ]}
          />
        </Field>
      )}

      {!keyOwner && (
        <>
          <Field label="API Key">
            <Input
              size="xs"
              value={form.apiKey}
              onChange={(e) => change({ apiKey: e.target.value })}
              placeholder={t('trading.wallets.apiKeyPlaceholder')}
              fontFamily="mono"
            />
          </Field>

          <Field label="API Secret">
            <Input
              size="xs"
              type="password"
              value={form.apiSecret}
              onChange={(e) => change({ apiSecret: e.target.value })}
              placeholder={t('trading.wallets.apiSecretPlaceholder')}
              fontFamily="mono"
            />
          </Field>
        </>
      )}
    </>
  );
};
