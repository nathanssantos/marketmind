import type { ScreenerFilterCondition } from '@marketmind/types';
import { Flex, HStack, Text } from '@chakra-ui/react';
import type { TFunction } from 'i18next';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import { Button, IconButton } from '@renderer/components/ui';

interface FilterChipProps {
  filters: ScreenerFilterCondition[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

const conditionText = ({ indicator, operator, value, valueMax, compareIndicator }: ScreenerFilterCondition, t: TFunction): string => {
  const name = indicator.replaceAll('_', ' ');
  if (operator === 'ABOVE') return `${name} > ${compareIndicator ?? value ?? ''}`;
  if (operator === 'BELOW') return `${name} < ${compareIndicator ?? value ?? ''}`;
  if (operator === 'BETWEEN') return `${name} ${value ?? ''}-${valueMax ?? ''}`;
  return t(`screener.conditions.${operator}`, { indicator: name, value: value ?? '' });
};

export const FilterChip = memo(({ filters, onRemove, onClearAll }: FilterChipProps) => {
  const { t } = useTranslation();

  if (filters.length === 0) return null;

  return (
    <Flex gap={1} flexWrap="wrap" align="center">
      {filters.map((filter) => (
        <HStack
          key={filter.id}
          bg="bg.muted"
          borderRadius="md"
          px={2}
          py={0.5}
          gap={1}
          fontSize="2xs"
        >
          <Text>{conditionText(filter, t)}</Text>
          <IconButton
            size="2xs"
            variant="ghost"
            aria-label={t('screener.filters.remove')}
            onClick={() => onRemove(filter.id)}
            minW={4}
            h={4}
          >
            <LuX size={10} />
          </IconButton>
        </HStack>
      ))}
      <Button size="2xs" variant="ghost" colorPalette="red" onClick={onClearAll}>
        {t('screener.filters.clearAll')}
      </Button>
    </Flex>
  );
});

FilterChip.displayName = 'FilterChip';
