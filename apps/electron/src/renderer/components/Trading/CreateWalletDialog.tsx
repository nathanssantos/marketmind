import { Stack } from '@chakra-ui/react';
import type { DialogControlProps, MarketType } from '@marketmind/types';
import { Callout, Field, FormDialog, Input, Select } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreateWalletForm, type WalletCreation, type WalletType } from './useCreateWalletForm';
import { WalletFundsFields } from './WalletFundsFields';
import { WalletKeyFields } from './WalletKeyFields';
import { WalletTypeNotice } from './WalletTypeNotice';

export type { WalletWithKey } from './useCreateWalletForm';

interface CreateWalletDialogProps extends DialogControlProps, WalletCreation {
  isCreating?: boolean;
}

export const CreateWalletDialog = ({ isOpen, isCreating = false, ...creation }: CreateWalletDialogProps): ReactElement => {
  const { t } = useTranslation();
  const { form, change, keyOwners, keyOwner, error, isComplete, submit, close } = useCreateWalletForm(creation);
  const { walletType, marketType, name } = form;

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={close}
      title={t('trading.wallets.createTitle')}
      onSubmit={() => { void submit(); }}
      submitLabel={t('trading.wallets.create')}
      submitColorPalette={walletType === 'live' ? 'red' : 'blue'}
      submitDisabled={!isComplete}
      isLoading={isCreating}
    >
      <Stack gap={3}>
        <Field label={t('trading.wallets.walletType')}>
          <Select
            size="xs"
            value={walletType}
            onChange={(value) => change({ walletType: value as WalletType })}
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
            onChange={(value) => change({ marketType: value as MarketType })}
            options={[
              { value: 'FUTURES', label: t('trading.wallets.marketFutures') },
              { value: 'SPOT', label: t('trading.wallets.marketSpot') },
            ]}
          />
        </Field>

        <WalletTypeNotice walletType={walletType} />

        <Field label={t('trading.wallets.name')}>
          <Input
            size="xs"
            value={name}
            onChange={(e) => change({ name: e.target.value })}
            placeholder={t('trading.wallets.namePlaceholder')}
          />
        </Field>

        {walletType === 'paper'
          ? <WalletFundsFields form={form} change={change} />
          : <WalletKeyFields form={form} change={change} keyOwners={keyOwners} keyOwner={keyOwner} />}

        {error && (
          <Callout tone="danger" compact>
            {error}
          </Callout>
        )}
      </Stack>
    </FormDialog>
  );
};
