import { Flex, Text } from '@chakra-ui/react';
import { Callout, Link } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuExternalLink } from 'react-icons/lu';
import type { WalletType } from './useCreateWalletForm';

const TESTNET_SITES = [
  { href: 'https://testnet.binance.vision/', label: 'Spot Testnet' },
  { href: 'https://testnet.binancefuture.com/', label: 'Futures Testnet' },
];

export const WalletTypeNotice = ({ walletType }: { walletType: WalletType }): ReactElement | null => {
  const { t } = useTranslation();

  if (walletType === 'live') {
    return (
      <Callout tone="warning" title={t('trading.wallets.liveWarning')} compact>
        {t('trading.wallets.liveDescription')}
      </Callout>
    );
  }

  if (walletType === 'testnet') {
    return (
      <Callout tone="info" title={t('trading.wallets.testnetInfo')} compact>
        <Text mb={1}>{t('trading.wallets.testnetDescription')}</Text>
        <Flex gap={3}>
          {TESTNET_SITES.map(({ href, label }) => (
            <Link key={href} href={href} target="_blank" color="blue.fg" fontSize="2xs">
              {label} <LuExternalLink style={{ display: 'inline' }} />
            </Link>
          ))}
        </Flex>
      </Callout>
    );
  }

  return null;
};
