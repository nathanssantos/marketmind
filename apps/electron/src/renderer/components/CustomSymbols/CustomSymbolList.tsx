import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw, LuTrash2 } from 'react-icons/lu';
import { Badge, EmptyState, IconButton, RecordRow } from '../ui';
import { categoryColor } from './customSymbolForm';
import { useCustomSymbolActions } from './useCustomSymbolActions';

interface CustomSymbolCardProps {
  customSymbol: RouterOutputs['customSymbol']['list'][number];
  isDeleting: boolean;
  isRebalancing: boolean;
  onDelete: () => void;
  onRebalance: () => void;
}

const CustomSymbolCard = ({ customSymbol, isDeleting, isRebalancing, onDelete, onRebalance }: CustomSymbolCardProps): ReactElement => {
  const { t } = useTranslation();
  const { name, symbol, category, components, lastRebalancedAt } = customSymbol;

  return (
    <RecordRow density="card">
      <Flex justify="space-between" align="start" mb={2}>
        <HStack gap={2}>
          <Text fontWeight="semibold" fontSize="sm">{name}</Text>
          <Badge size="xs" colorPalette="blue">{symbol}</Badge>
          <Badge size="xs" colorPalette={categoryColor(category)}>
            {t(`customSymbols.categories.${category}`)}
          </Badge>
        </HStack>
        <HStack gap={1}>
          <IconButton
            size="2xs"
            variant="ghost"
            aria-label={t('customSymbols.rebalance')}
            onClick={onRebalance}
            disabled={isRebalancing}
          >
            <LuRefreshCw />
          </IconButton>
          <IconButton
            size="2xs"
            variant="ghost"
            colorPalette="red"
            aria-label={t('common.delete')}
            onClick={onDelete}
            disabled={isDeleting}
          >
            <LuTrash2 />
          </IconButton>
        </HStack>
      </Flex>
      <HStack gap={1} flexWrap="wrap">
        {components.map((component) => (
          <Badge key={component.id} size="xs" variant="subtle" colorPalette="gray">
            {component.symbol} {(component.weight * 100).toFixed(1)}%
          </Badge>
        ))}
      </HStack>
      {lastRebalancedAt && (
        <Text fontSize="2xs" color="fg.muted" mt={1}>
          {t('customSymbols.lastRebalanced')}: {new Date(lastRebalancedAt).toLocaleDateString()}
        </Text>
      )}
    </RecordRow>
  );
};

export const CustomSymbolList = (): ReactElement => {
  const { t } = useTranslation();
  const { customSymbols, isDeleting, isRebalancing, remove, rebalance } = useCustomSymbolActions();

  return (
    <Stack gap={3} pt={3}>
      {customSymbols?.length === 0 && <EmptyState size="sm" title={t('common.noResults')} />}
      {customSymbols?.map((customSymbol) => (
        <CustomSymbolCard
          key={customSymbol.id}
          customSymbol={customSymbol}
          isDeleting={isDeleting}
          isRebalancing={isRebalancing}
          onDelete={() => { void remove(customSymbol.id); }}
          onRebalance={() => { void rebalance(customSymbol.id); }}
        />
      ))}
    </Stack>
  );
};
