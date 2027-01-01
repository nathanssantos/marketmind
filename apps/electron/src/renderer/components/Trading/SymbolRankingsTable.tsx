import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { Badge, CryptoIcon, EmptyState, LoadingSpinner } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import { formatCompactNumber } from '@renderer/utils/compactNumber';
import { formatSignedPercent } from '@renderer/utils/currencyFormatter';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type SymbolScore = RouterOutputs['autoTrading']['getDynamicSymbolScores'][number];

interface SymbolRankingsTableProps {
  symbolScores: SymbolScore[];
  isLoading: boolean;
  activeSymbols: Set<string>;
}

const formatUsd = (value: number): string =>
  `$${formatCompactNumber(value, { decimals: 1, decimalsBelowThousand: 0, hasTrillions: true })}`;

export const SymbolRankingsTable = ({ symbolScores, isLoading, activeSymbols }: SymbolRankingsTableProps): ReactElement => {
  const { t } = useTranslation();

  if (isLoading) {
    return <LoadingSpinner />;
  }

  if (symbolScores.length === 0) {
    return <EmptyState size="sm" title={t('tradingProfiles.dynamicSelection.noScores')} />;
  }

  return (
    <Stack gap={0} borderWidth="1px" borderRadius="md" overflow="hidden">
      <Flex
        bg="bg.muted"
        px={4}
        py={2}
        borderBottomWidth="1px"
        fontWeight="semibold"
        fontSize="xs"
        color="fg.muted"
      >
        <Text flex="0 0 40px">#</Text>
        <Text flex="1">{t('tradingProfiles.dynamicSelection.symbol')}</Text>
        <Text flex="0 0 80px" textAlign="right">{t('tradingProfiles.dynamicSelection.score')}</Text>
        <Text flex="0 0 100px" textAlign="right">{t('tradingProfiles.dynamicSelection.marketCap')}</Text>
        <Text flex="0 0 80px" textAlign="right">{t('tradingProfiles.dynamicSelection.volume')}</Text>
        <Text flex="0 0 80px" textAlign="right">{t('tradingProfiles.dynamicSelection.change')}</Text>
        <Text flex="0 0 60px" textAlign="center">{t('tradingProfiles.dynamicSelection.status')}</Text>
      </Flex>

      {symbolScores.map((score, index) => (
        <Flex
          key={score.symbol}
          px={4}
          py={2}
          borderBottomWidth={index < symbolScores.length - 1 ? '1px' : 0}
          align="center"
          _hover={{ bg: 'bg.muted' }}
        >
          <Text flex="0 0 40px" fontSize="sm" fontWeight="medium" color="fg.muted">
            {index + 1}
          </Text>
          <Flex flex="1" align="center" gap={2}>
            <CryptoIcon symbol={score.symbol} size={18} />
            <Text fontSize="sm" fontWeight="medium" fontFamily="mono">
              {score.symbol}
            </Text>
            <Box
              px={1.5}
              py={0.5}
              bg="bg.muted"
              borderRadius="sm"
              fontSize="2xs"
            >
              #{score.marketCapRank}
            </Box>
          </Flex>
          <Text flex="0 0 80px" fontSize="sm" textAlign="right" fontWeight="bold">
            {score.compositeScore.toFixed(1)}
          </Text>
          <Text flex="0 0 100px" fontSize="xs" textAlign="right" color="fg.muted">
            {formatUsd(score.rawData.marketCap)}
          </Text>
          <Text flex="0 0 80px" fontSize="xs" textAlign="right" color="fg.muted">
            {formatUsd(score.rawData.volume24h)}
          </Text>
          <Text
            flex="0 0 80px"
            fontSize="xs"
            textAlign="right"
            color={score.rawData.priceChange24h >= 0 ? 'trading.profit' : 'trading.loss'}
          >
            {formatSignedPercent(score.rawData.priceChange24h)}
          </Text>
          <Flex flex="0 0 60px" justify="center">
            {activeSymbols.has(score.symbol) ? (
              <Badge colorPalette="green" size="sm">
                {t('common.active')}
              </Badge>
            ) : (
              <Badge colorPalette="gray" size="sm">
                -
              </Badge>
            )}
          </Flex>
        </Flex>
      ))}
    </Stack>
  );
};
