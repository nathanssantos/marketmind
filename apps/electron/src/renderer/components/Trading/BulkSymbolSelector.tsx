import { Box, Flex, HStack, Spinner, Stack, Text } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { Button, Checkbox, CryptoIcon } from '@renderer/components/ui';
import { useTopCoinsByMarketCap } from '@renderer/hooks/useBackendAutoTrading';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { MarketTypeToggle } from './MarketTypeToggle';

const COINS_LISTED = 50;

interface CoinRowProps {
  symbol: string;
  rank: number;
  isSelected: boolean;
  onToggle: () => void;
}

const CoinRow = ({ symbol, rank, isSelected, onToggle }: CoinRowProps): ReactElement => (
  <HStack justify="space-between">
    <HStack>
      <Checkbox checked={isSelected} onCheckedChange={onToggle} />
      <Box
        bg="bg.muted"
        px={1.5}
        py={0.5}
        borderRadius="sm"
        minW="32px"
        textAlign="center"
      >
        <Text fontSize="xs" fontWeight="bold" color="fg.muted">
          #{rank}
        </Text>
      </Box>
      <CryptoIcon symbol={symbol} size={16} />
      <Text fontSize="sm" fontFamily="mono">{symbol}</Text>
    </HStack>
  </HStack>
);

interface BulkSymbolSelectorProps {
  selectedSymbols: string[];
  onSymbolsChange: (symbols: string[]) => void;
  marketType: MarketType;
  onMarketTypeChange: (marketType: MarketType) => void;
}

export const BulkSymbolSelector = ({
  selectedSymbols,
  onSymbolsChange,
  marketType,
  onMarketTypeChange,
}: BulkSymbolSelectorProps): ReactElement => {
  const { t } = useTranslation();
  const { topCoins, isLoadingTopCoins } = useTopCoinsByMarketCap(marketType, COINS_LISTED);

  const toggleSymbol = (symbol: string): void => {
    onSymbolsChange(
      selectedSymbols.includes(symbol)
        ? selectedSymbols.filter((selected) => selected !== symbol)
        : [...selectedSymbols, symbol],
    );
  };

  return (
    <Stack gap={4}>
      <MarketTypeToggle size="sm" value={marketType} onChange={onMarketTypeChange} />

      <Box>
        <Flex justify="space-between" align="center" mb={2}>
          <Text fontSize="sm" fontWeight="medium">
            {t('tradingProfiles.watchers.topSymbols', { count: COINS_LISTED })}
          </Text>
          <HStack gap={2}>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => onSymbolsChange(topCoins.map(({ binanceSymbol }) => binanceSymbol))}
              disabled={isLoadingTopCoins}
            >
              {t('tradingProfiles.watchers.selectAll')}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => onSymbolsChange([])} disabled={isLoadingTopCoins}>
              {t('tradingProfiles.watchers.deselectAll')}
            </Button>
          </HStack>
        </Flex>

        {isLoadingTopCoins ? (
          <Flex justify="center" py={4}>
            <Spinner size="sm" />
          </Flex>
        ) : (
          <Box borderWidth="1px" borderRadius="md" p={3} maxH="200px" overflowY="auto">
            <Stack gap={2}>
              {topCoins.map(({ binanceSymbol, marketCapRank }) => (
                <CoinRow
                  key={binanceSymbol}
                  symbol={binanceSymbol}
                  rank={marketCapRank}
                  isSelected={selectedSymbols.includes(binanceSymbol)}
                  onToggle={() => toggleSymbol(binanceSymbol)}
                />
              ))}
            </Stack>
          </Box>
        )}

        <Text fontSize="xs" color="fg.muted" mt={2}>
          {t('tradingProfiles.watchers.selectedCount', { count: selectedSymbols.length })}
        </Text>
      </Box>
    </Stack>
  );
};
