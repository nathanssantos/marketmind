import { Flex, Stack, Text } from '@chakra-ui/react';
import { Badge, ConfirmationDialog, CreateActionButton, EmptyState, FormSection, LoadingSpinner } from '@renderer/components/ui';
import { useBackendWallet } from '@renderer/hooks/useBackendWallet';
import { useDisclosure } from '@renderer/hooks';
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useUIStore } from '../../store/uiStore';
import { CreateWalletDialog } from './CreateWalletDialog';
import { useWalletDeletion } from './useWalletDeletion';
import { useWalletMaintenance } from './useWalletMaintenance';
import { WalletCard } from './WalletCard';
import { walletsWithBinanceKey, walletViewOf } from './walletView';

export const WalletManager = (): ReactElement => {
  const { t } = useTranslation();

  const {
    wallets: storedWallets,
    isLoading,
    createPaperWallet,
    createWallet,
    createWalletWithKeyOf,
    isCreatingPaper,
    isCreating,
  } = useBackendWallet();
  const { isBusy, syncWallet, backfillHistory, runAudit } = useWalletMaintenance();
  const deletion = useWalletDeletion();
  const createDialog = useDisclosure();

  const wallets = useMemo(() => storedWallets.map(walletViewOf), [storedWallets]);
  const walletsWithKey = useMemo(() => walletsWithBinanceKey(storedWallets), [storedWallets]);
  const activeWalletId = wallets[0]?.id;

  return (
    <Stack gap={4} w="100%">
      <FormSection
        title={
          <Flex align="center" gap={2}>
            <Text as="span">{t('trading.wallets.title')}</Text>
            {wallets.length > 0 && (
              <Badge size="sm" colorPalette="blue">{wallets.length}</Badge>
            )}
          </Flex>
        }
        action={
          <CreateActionButton
            label={t('trading.wallets.create')}
            onClick={createDialog.open}
            disabled={isCreatingPaper || isCreating}
            data-testid="wallet-create-trigger"
          />
        }
      />

      {isLoading && <LoadingSpinner />}

      {!isLoading && wallets.length === 0 && <EmptyState size="sm" title={t('trading.wallets.emptyReal')} />}

      {!isLoading && wallets.length > 0 && (
        <Stack gap={2}>
          {wallets.map((wallet) => (
            <WalletCard
              key={wallet.id}
              wallet={wallet}
              isActive={wallet.id === activeWalletId}
              onDelete={() => deletion.requestDeletion(wallet)}
              onViewPerformance={() => useUIStore.getState().setAnalyticsOpen(true)}
              onSync={() => { void syncWallet(wallet.id); }}
              onFullResync={() => { void backfillHistory(wallet.id); }}
              onRunAudit={() => { void runAudit(wallet.id); }}
              isDeleting={deletion.isDeleting}
              isSyncing={isBusy(wallet.id)}
            />
          ))}
        </Stack>
      )}

      <CreateWalletDialog
        isOpen={createDialog.isOpen}
        onClose={createDialog.close}
        onCreate={({ initialBalance, ...wallet }) => {
          void createPaperWallet({ ...wallet, initialBalance: initialBalance.toString() });
        }}
        onCreateReal={async (wallet) => { await createWallet(wallet); }}
        onCreateWithKeyOf={async (wallet) => { await createWalletWithKeyOf(wallet); }}
        walletsWithKey={walletsWithKey}
        isCreating={isCreatingPaper || isCreating}
      />

      <ConfirmationDialog
        isOpen={deletion.walletToDelete !== null}
        onClose={deletion.closeDialog}
        onConfirm={() => { void deletion.confirmDeletion(); }}
        title={t('trading.dialogs.deleteWallet.title', { name: deletion.walletToDelete?.name ?? '' })}
        description={t(deletion.isExchangeKeyRefused ? 'trading.dialogs.deleteWallet.message.exchangeKeyRefused' : 'trading.dialogs.deleteWallet.description')}
        confirmLabel={t('trading.wallets.delete')}
        isDestructive
        ignoreHeldEnter
        isLoading={deletion.isDeleting}
      />
    </Stack>
  );
};
