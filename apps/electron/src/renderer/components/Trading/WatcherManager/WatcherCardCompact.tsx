import type { MarketType } from '@marketmind/types';
import { Box, Flex, Text } from '@chakra-ui/react';
import { Badge, CryptoIcon } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPause } from 'react-icons/lu';
import { OptionsMenu } from '../OptionsMenu';

export interface WatcherCardCompactProps {
  symbol: string;
  interval: string;
  profileName?: string;
  marketType?: MarketType;
  isRunning: boolean;
  onStop: () => void;
  isStopping?: boolean;
}

export const WatcherCardCompact = ({
  symbol,
  interval,
  profileName,
  marketType = 'FUTURES',
  isRunning,
  onStop,
  isStopping = false,
}: WatcherCardCompactProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex
      align="center"
      gap={2}
      px={3}
      py={2}
      bg="bg.muted"
      borderRadius="md"
      _hover={{ bg: 'bg.subtle' }}
    >
      <Box w={1.5} h={1.5} borderRadius="full" bg={isRunning ? 'green.fg' : 'fg.muted'} flexShrink={0} data-running={isRunning} />
      <CryptoIcon symbol={symbol} size={16} />
      <Text fontWeight="semibold" fontSize="sm" truncate flex="0 0 auto" minW="60px">
        {symbol.replace('USDT', '')}
      </Text>
      <Badge colorPalette="blue" variant="subtle" size="xs">
        {interval}
      </Badge>
      <Badge colorPalette={marketType === 'FUTURES' ? 'orange' : 'green'} variant="subtle" size="xs">
        {marketType}
      </Badge>
      {profileName && (
        <Text fontSize="2xs" color="fg.muted" truncate flex={1}>
          {profileName}
        </Text>
      )}
      {!profileName && <Box flex={1} />}
      <OptionsMenu
        id={`watcher-compact-${symbol}-${interval}`}
        label={t('tradingProfiles.watchers.options')}
        minW="150px"
        isCompact
        isDisabled={isStopping}
        options={[{
          value: 'stop',
          label: t('tradingProfiles.watchers.stop'),
          icon: <LuPause />,
          onSelect: onStop,
          isDestructive: true,
          isDisabled: isStopping,
        }]}
      />
    </Flex>
  );
};
