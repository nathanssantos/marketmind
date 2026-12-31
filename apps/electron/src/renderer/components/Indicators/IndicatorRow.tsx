import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import { Badge } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuPencil, LuTrash2 } from 'react-icons/lu';
import { RowAction } from '../Layout/RowAction';

interface IndicatorRowProps {
  indicator: UserIndicator;
  isDuplicating: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const paramsSummary = ({ catalogType, params }: UserIndicator): string =>
  (INDICATOR_CATALOG[catalogType]?.params ?? [])
    .filter(({ key, cosmetic }) => !cosmetic && (params[key] ?? null) !== null)
    .map(({ key }) => `${key}=${String(params[key])}`)
    .join(' · ');

export const IndicatorRow = ({ indicator, isDuplicating, onEdit, onDuplicate, onDelete }: IndicatorRowProps): ReactElement => {
  const { t } = useTranslation();
  const summary = paramsSummary(indicator);

  return (
    <Flex
      align="center"
      justify="space-between"
      px={3}
      py={2}
      borderWidth="1px"
      borderColor="border.subtle"
      rounded="md"
      gap={3}
    >
      <Stack gap={0.5} flex={1} minW={0}>
        <HStack gap={2}>
          <Text fontSize="sm" fontWeight="medium" truncate>
            {indicator.label}
          </Text>
          {indicator.isCustom && (
            <Badge size="xs" colorPalette="purple">
              {t('settings.indicators.custom')}
            </Badge>
          )}
        </HStack>
        {summary && (
          <Text fontSize="xs" color="fg.muted" truncate>
            {summary}
          </Text>
        )}
      </Stack>
      <HStack gap={1}>
        <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={onEdit} />
        <RowAction label={t('settings.indicators.duplicate')} icon={<LuCopy />} onClick={onDuplicate} isDisabled={isDuplicating} />
        <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={onDelete} isDestructive />
      </HStack>
    </Flex>
  );
};
