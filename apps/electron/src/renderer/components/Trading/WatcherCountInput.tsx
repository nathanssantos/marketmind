import { Box, Flex, Text } from '@chakra-ui/react';
import { AUTO_TRADING_CONFIG } from '@marketmind/types';
import { NumberInput } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface WatcherCountInputProps {
  count: number;
  onChange: (count: number) => void;
  max: number;
  isLoadingMax: boolean;
  tooltip: string;
  size: 'xs' | 'sm';
}

export const WatcherCountInput = ({ count, onChange, max, isLoadingMax, tooltip, size }: WatcherCountInputProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex align="center" gap={2}>
      <Box flex="0 0 70px">
        <NumberInput
          min={AUTO_TRADING_CONFIG.TARGET_COUNT.MIN}
          max={max}
          value={count}
          onChange={(e) => onChange(parseInt(e.target.value, 10) || 1)}
          size={size}
          px={3}
        />
      </Box>
      <Text fontSize="xs" color="fg.muted" whiteSpace="nowrap" title={tooltip}>
        {t('tradingProfiles.dynamicSelection.maxCount', { max: isLoadingMax ? '...' : max })}
      </Text>
    </Flex>
  );
};
