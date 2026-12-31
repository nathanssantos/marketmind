import { DialogShell } from '@renderer/components/ui';
import type { DialogControlProps } from '@marketmind/types';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { WalletManager } from './WalletManager';

type WalletsDialogProps = DialogControlProps;

export const WalletsDialog = memo(({ isOpen, onClose }: WalletsDialogProps) => {
  const { t } = useTranslation();
  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="xl"
      title={t('trading.wallets.title')}
      description={t('trading.wallets.dialogDescription')}
      hideFooter
    >
      <WalletManager />
    </DialogShell>
  );
});

WalletsDialog.displayName = 'WalletsDialog';
