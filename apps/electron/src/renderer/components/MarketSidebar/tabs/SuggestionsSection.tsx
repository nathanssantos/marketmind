import type { MarketType } from '@marketmind/types';
import { Badge, Button, CryptoIcon, Separator, Slider } from '@renderer/components/ui';
import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useSignalSuggestions } from '@renderer/hooks/useSignalSuggestions';
import { memo, useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck, LuX } from 'react-icons/lu';
import { formatSuggestionPrice } from './watchersTabUtils';

type Suggestion = ReturnType<typeof useSignalSuggestions>['suggestions'][number];

const DEFAULT_SIZE_PERCENT = 10;

interface PriceFactProps {
  label: string;
  value: string;
  color?: string;
}

const PriceFact = ({ label, value, color }: PriceFactProps): ReactElement => (
  <Box>
    <Text fontSize="2xs" color="fg.muted">{label}</Text>
    <Text fontSize="xs" fontWeight="medium" color={color}>{value}</Text>
  </Box>
);

interface SuggestionCardProps {
  suggestion: Suggestion;
  onAccept: (id: string, positionSizePercent?: number) => Promise<unknown>;
  onReject: (id: string) => Promise<unknown>;
  isAccepting: boolean;
  isRejecting: boolean;
  onNavigate?: (symbol: string, marketType?: MarketType) => void;
}

const SuggestionCard = memo(({ suggestion, onAccept, onReject, isAccepting, isRejecting, onNavigate }: SuggestionCardProps) => {
  const { t } = useTranslation();
  const [sizePercent, setSizePercent] = useState(Number(suggestion.positionSizePercent ?? DEFAULT_SIZE_PERCENT));

  const isLong = suggestion.side === 'LONG';
  const expiresAt = suggestion.expiresAt ? new Date(suggestion.expiresAt) : null;
  const isExpired = expiresAt ? expiresAt < new Date() : false;

  const handleAccept = useCallback(() => {
    void onAccept(suggestion.id, sizePercent);
  }, [onAccept, suggestion.id, sizePercent]);

  const handleReject = useCallback(() => {
    void onReject(suggestion.id);
  }, [onReject, suggestion.id]);

  return (
    <Box
      bg="bg.muted"
      borderRadius="md"
      p={3}
      borderLeft="3px solid"
      borderLeftColor={isLong ? 'trading.long' : 'trading.short'}
    >
      <Flex justify="space-between" align="center" mb={2}>
        <Flex align="center" gap={2}>
          <CryptoIcon
            symbol={suggestion.symbol}
            size={14}
            onClick={() => onNavigate?.(suggestion.symbol, 'FUTURES')}
            cursor={onNavigate ? 'pointer' : 'default'}
          />
          <Text
            fontWeight="bold"
            fontSize="xs"
            cursor={onNavigate ? 'pointer' : 'default'}
            _hover={onNavigate ? { color: 'accent.solid' } : undefined}
            onClick={() => onNavigate?.(suggestion.symbol, 'FUTURES')}
          >
            {suggestion.symbol}
          </Text>
          <Badge colorPalette={isLong ? 'green' : 'red'} size="xs">
            {isLong ? t('common.long') : t('common.short')}
          </Badge>
          <Badge colorPalette="blue" size="xs">{suggestion.interval}</Badge>
        </Flex>
        {isExpired && (
          <Badge colorPalette="orange" size="xs">{t('trading.suggestions.expired')}</Badge>
        )}
      </Flex>

      <Text fontSize="xs" color="fg.muted" mb={1}>{suggestion.setupType}</Text>

      <Flex gap={3} mb={2} wrap="wrap">
        <PriceFact label={t('common.entry')} value={formatSuggestionPrice(suggestion.entryPrice)} />
        {suggestion.stopLoss && (
          <PriceFact label={t('common.stopLoss')} value={formatSuggestionPrice(suggestion.stopLoss)} color="trading.loss" />
        )}
        {suggestion.takeProfit && (
          <PriceFact label={t('common.takeProfit')} value={formatSuggestionPrice(suggestion.takeProfit)} color="trading.profit" />
        )}
        {suggestion.riskRewardRatio && (
          <PriceFact label="R:R" value={Number(suggestion.riskRewardRatio).toFixed(1)} />
        )}
      </Flex>

      <Box mb={2}>
        <Flex justify="space-between" align="center" mb={1}>
          <Text fontSize="2xs" color="fg.muted">{t('trading.suggestions.positionSize')}</Text>
          <Text fontSize="2xs" color="fg.muted">{sizePercent}%</Text>
        </Flex>
        <Slider
          value={[sizePercent]}
          onValueChange={(v) => setSizePercent(v[0] ?? DEFAULT_SIZE_PERCENT)}
          min={0.3}
          max={100}
          step={0.1}
        />
      </Box>

      <HStack gap={2}>
        <Button
          size="2xs"
          colorPalette="green"
          onClick={handleAccept}
          loading={isAccepting}
          disabled={isExpired || isRejecting}
          flex={1}
        >
          <LuCheck />
          {t('trading.suggestions.accept')}
        </Button>
        <Button
          size="2xs"
          colorPalette="red"
          variant="outline"
          onClick={handleReject}
          loading={isRejecting}
          disabled={isAccepting}
          flex={1}
        >
          <LuX />
          {t('trading.suggestions.reject')}
        </Button>
      </HStack>
    </Box>
  );
});

SuggestionCard.displayName = 'SuggestionCard';

export const SuggestionsSection = memo(({ walletId, userId }: { walletId: string; userId?: string }) => {
  const { t } = useTranslation();
  const { suggestions, isLoading, accept, reject, isAccepting, isRejecting } = useSignalSuggestions(walletId, userId);
  const globalActions = useGlobalActionsOptional();

  if (isLoading || suggestions.length === 0) return null;

  return (
    <>
      <Separator />
      <Flex justify="space-between" align="center">
        <Flex align="center" gap={2}>
          <Text fontSize="sm" fontWeight="bold">
            {t('trading.suggestions.title')}
          </Text>
          <Badge colorPalette="yellow" size="xs">
            {suggestions.length}
          </Badge>
        </Flex>
      </Flex>
      <Stack gap={2}>
        {suggestions.map((s) => (
          <SuggestionCard
            key={s.id}
            suggestion={s}
            onAccept={accept}
            onReject={reject}
            isAccepting={isAccepting}
            isRejecting={isRejecting}
            onNavigate={globalActions?.navigateToSymbol}
          />
        ))}
      </Stack>
    </>
  );
});

SuggestionsSection.displayName = 'SuggestionsSection';
