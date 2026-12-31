import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { Badge, EmptyState, LoadingSpinner } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type Rotation = RouterOutputs['autoTrading']['getRotationHistory']['history'][number];

interface RotatedSymbolsProps {
  title: string;
  symbols: string[];
  color: string;
  palette: string;
}

const RotatedSymbols = ({ title, symbols, color, palette }: RotatedSymbolsProps): ReactElement | null => {
  if (symbols.length === 0) return null;
  return (
    <Box>
      <Text fontSize="xs" color={color} fontWeight="medium" mb={1}>
        {title} ({symbols.length})
      </Text>
      <HStack flexWrap="wrap" gap={1}>
        {symbols.map((symbol) => (
          <Badge key={symbol} colorPalette={palette} size="sm">
            {symbol}
          </Badge>
        ))}
      </HStack>
    </Box>
  );
};

interface RotationHistoryListProps {
  rotationHistory: Rotation[];
  isLoading: boolean;
}

export const RotationHistoryList = ({ rotationHistory, isLoading }: RotationHistoryListProps): ReactElement => {
  const { t } = useTranslation();

  if (isLoading) return <LoadingSpinner />;

  if (rotationHistory.length === 0) {
    return <EmptyState size="sm" title={t('tradingProfiles.dynamicSelection.noHistory')} />;
  }

  return (
    <Stack gap={3}>
      {rotationHistory.map((rotation) => (
        <Box
          key={rotation.timestamp}
          p={4}
          borderWidth="1px"
          borderRadius="md"
          bg="bg.muted"
        >
          <Flex justify="space-between" align="center" mb={3}>
            <Text fontSize="sm" fontWeight="semibold">
              {new Date(rotation.timestamp).toLocaleString()}
            </Text>
          </Flex>

          <Flex gap={4} flexWrap="wrap">
            <RotatedSymbols
              title={`+ ${t('tradingProfiles.dynamicSelection.added')}`}
              symbols={rotation.added}
              color="trading.profit"
              palette="green"
            />
            <RotatedSymbols
              title={`- ${t('tradingProfiles.dynamicSelection.removed')}`}
              symbols={rotation.removed}
              color="trading.loss"
              palette="red"
            />
          </Flex>

          <Text fontSize="xs" color="fg.muted" mt={2}>
            {t('tradingProfiles.dynamicSelection.keptCount', { count: rotation.kept.length })}
          </Text>
        </Box>
      ))}
    </Stack>
  );
};
