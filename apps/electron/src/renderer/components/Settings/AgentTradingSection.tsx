import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { Badge, Callout, ConfirmationDialog, EmptyState, FormRow, FormSection, LoadingSpinner, Switch } from '@renderer/components/ui';
import { useReportedAction } from '@renderer/hooks/useReportedAction';
import { useToast } from '@renderer/hooks/useToast';
import { trpc } from '@renderer/utils/trpc';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuBot } from 'react-icons/lu';

export const AgentTradingSection = (): ReactElement => {
  const { t } = useTranslation();
  const { success: toastSuccess } = useToast();
  const report = useReportedAction();
  const utils = trpc.useUtils();

  const { data, isLoading } = trpc.wallet.list.useQuery();
  const wallets = data ?? [];
  const updateWallet = trpc.wallet.update.useMutation({
    onSuccess: () => utils.wallet.list.invalidate(),
  });
  const [walletIdToConfirm, setWalletIdToConfirm] = useState<string | null>(null);

  const allowAgent = async (walletId: string): Promise<void> => {
    await updateWallet.mutateAsync({ id: walletId, agentTradingEnabled: true });
    const name = wallets.find(({ id }) => id === walletId)?.name ?? '';
    toastSuccess(t('settings.security.agentTrading.enabled', { name }));
  };

  const blockAgent = async (walletId: string, name: string): Promise<void> => {
    await updateWallet.mutateAsync({ id: walletId, agentTradingEnabled: false });
    toastSuccess(t('settings.security.agentTrading.disabled', { name }));
  };

  const confirmAgent = async (): Promise<void> => {
    if (walletIdToConfirm === null) return;
    await report(() => allowAgent(walletIdToConfirm), t('settings.security.agentTrading.toggleFailed'));
    setWalletIdToConfirm(null);
  };

  const renderWallets = (): ReactElement => {
    if (isLoading) return <LoadingSpinner />;
    if (wallets.length === 0) return <EmptyState title={t('settings.security.agentTrading.noWallets')} />;

    return (
      <Stack gap={1.5}>
        {wallets.map(({ id, name, walletType, agentTradingEnabled }) => (
          <FormRow
            key={id}
            label={
              <HStack gap={2}>
                <Box color="fg.muted"><LuBot size={14} /></Box>
                <Text fontSize="sm">{name}</Text>
                <Badge size="sm" colorPalette={walletType === 'paper' ? 'gray' : 'orange'}>
                  {t(`trading.wallets.typeBadge.${walletType ?? 'paper'}`)}
                </Badge>
              </HStack>
            }
            helper={t('settings.security.agentTrading.perWalletHelper')}
          >
            <Switch
              checked={agentTradingEnabled}
              disabled={updateWallet.isPending}
              onCheckedChange={(isAllowed) => {
                if (isAllowed) setWalletIdToConfirm(id);
                else void report(() => blockAgent(id, name), t('settings.security.agentTrading.toggleFailed'));
              }}
              data-testid={`agent-trading-toggle-${id}`}
            />
          </FormRow>
        ))}
      </Stack>
    );
  };

  return (
    <>
      <FormSection
        title={t('settings.security.agentTrading.title')}
        description={t('settings.security.agentTrading.description')}
      >
        <Callout tone="warning" compact>
          {t('settings.security.agentTrading.warning')}
        </Callout>
        {renderWallets()}
      </FormSection>

      <ConfirmationDialog
        isOpen={walletIdToConfirm !== null}
        onClose={() => setWalletIdToConfirm(null)}
        onConfirm={() => { void confirmAgent(); }}
        title={t('settings.security.agentTrading.confirmTitle')}
        description={t('settings.security.agentTrading.confirmBody')}
        confirmLabel={t('settings.security.agentTrading.confirmCta')}
        isDestructive
        isLoading={updateWallet.isPending}
      />
    </>
  );
};
