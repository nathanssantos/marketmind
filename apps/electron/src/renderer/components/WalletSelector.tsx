import { Badge, Button, Popover } from '@renderer/components/ui';
import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { memo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCoins, LuSettings, LuWallet } from 'react-icons/lu';
import { useActiveWallet } from '../hooks/useActiveWallet';
import { useUIStore } from '../store/uiStore';

type SelectableWallet = ReturnType<typeof useActiveWallet>['wallets'][number];

const WALLET_TYPE_PALETTE: Partial<Record<string, string>> = { live: 'green', paper: 'blue' };

interface WalletOptionProps {
  wallet: SelectableWallet;
  isActive: boolean;
  onSelect: () => void;
}

const WalletOption = ({ wallet, isActive, onSelect }: WalletOptionProps): ReactElement => (
  <Flex
    px={3}
    py={1.5}
    cursor="pointer"
    _hover={{ bg: 'bg.muted' }}
    align="center"
    justify="space-between"
    bg={isActive ? 'bg.subtle' : undefined}
    onClick={onSelect}
  >
    <HStack gap={2}>
      <LuCoins size={12} />
      <Text fontSize="xs">{wallet.name}</Text>
    </HStack>
    <Badge size="sm" variant="subtle" colorPalette={WALLET_TYPE_PALETTE[wallet.walletType ?? ''] ?? 'orange'}>
      {wallet.walletType}
    </Badge>
  </Flex>
);

export const WalletSelector = memo(() => {
  const { t } = useTranslation();
  const { activeWallet, wallets, setActiveWalletId, isLoading } = useActiveWallet();
  const [isOpen, setIsOpen] = useState(false);
  const openWalletsDialog = (): void => useUIStore.getState().setWalletsDialogOpen(true);

  if (isLoading) return null;

  if (wallets.length === 0) {
    return (
      <Button
        size="2xs"
        variant="outline"
        color="fg.muted"
        onClick={openWalletsDialog}
        aria-label={t('walletSelector.manage')}
        data-testid="wallet-selector-empty"
      >
        <LuWallet />
        {t('walletSelector.noWallets')}
      </Button>
    );
  }

  const select = (walletId: string): void => {
    setActiveWalletId(walletId);
    setIsOpen(false);
  };

  const openManage = (): void => {
    setIsOpen(false);
    openWalletsDialog();
  };

  return (
    <Popover
      open={isOpen}
      onOpenChange={(details) => setIsOpen(details.open)}
      showArrow={false}
      width="280px"
      positioning={{ placement: 'bottom-end', offset: { mainAxis: 8 } }}
      trigger={
        <Button
          size="2xs"
          variant="outline"
          color="fg.muted"
          aria-label={t('walletSelector.title')}
        >
          <LuWallet />
          {activeWallet?.name ?? t('walletSelector.title')}
        </Button>
      }
    >
      <Stack gap={0} py={1}>
        {wallets.map((wallet) => (
          <WalletOption
            key={wallet.id}
            wallet={wallet}
            isActive={wallet.id === activeWallet?.id}
            onSelect={() => select(wallet.id)}
          />
        ))}

        <Box h="1px" bg="border" my={1} />
        <Flex
          px={3}
          py={1.5}
          cursor="pointer"
          _hover={{ bg: 'bg.muted' }}
          align="center"
          gap={2}
          onClick={openManage}
          data-testid="wallet-selector-manage"
        >
          <LuSettings size={12} />
          <Text fontSize="xs">{t('walletSelector.manage')}</Text>
        </Flex>
      </Stack>
    </Popover>
  );
});

WalletSelector.displayName = 'WalletSelector';
