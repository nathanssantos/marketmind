import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import type { ConfluenceConditionDto } from '@marketmind/types';
import { Badge, IconButton, Switch, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronUp, LuPencil, LuTrash2 } from 'react-icons/lu';

interface ConfluenceConditionCardProps {
  condition: ConfluenceConditionDto;
  indicator: UserIndicator | undefined;
  isFirst: boolean;
  isLast: boolean;
  isSaving: boolean | undefined;
  onToggle: (enabled: boolean) => void;
  onMove: (direction: -1 | 1) => void;
  onEdit: () => void;
  onDelete: () => void;
}

interface MoveButtonProps {
  label: string;
  icon: ReactNode;
  isDisabled: boolean | undefined;
  onClick: () => void;
}

const SIDE_COLORS: Record<ConfluenceConditionDto['side'], string> = { LONG: 'green', SHORT: 'red', BOTH: 'gray' };

const thresholdText = (threshold: ConfluenceConditionDto['threshold']): string =>
  Array.isArray(threshold) ? `[${threshold.join(', ')}]` : String(threshold ?? '');

const MoveButton = ({ label, icon, isDisabled, onClick }: MoveButtonProps): ReactElement => (
  <TooltipWrapper label={label} showArrow>
    <IconButton size="2xs" variant="ghost" aria-label={label} onClick={onClick} disabled={isDisabled}>
      {icon}
    </IconButton>
  </TooltipWrapper>
);

const ConditionSummary = ({ condition, indicator }: Pick<ConfluenceConditionCardProps, 'condition' | 'indicator'>): ReactElement => {
  const { t } = useTranslation();
  const { tier, side, timeframe, weight, op, threshold } = condition;
  const isRequired = tier === 'required';

  return (
    <Stack gap={1} flex={1} minW={0}>
      <HStack gap={2} flexWrap="wrap">
        <Text fontSize="sm" fontWeight="semibold" truncate>
          {indicator?.label ?? t('confluence.editor.missing')}
        </Text>
        <Badge size="sm" colorPalette={isRequired ? 'orange' : 'blue'}>
          {t(`confluence.tier.${tier}Short`, { defaultValue: isRequired ? 'req' : 'pref' })}
        </Badge>
        <Badge size="sm" colorPalette={SIDE_COLORS[side]}>
          {t(`confluence.side.${side.toLowerCase()}`, { defaultValue: side })}
        </Badge>
        <Badge size="sm" variant="outline">
          {t(`confluence.timeframes.${timeframe}`, { defaultValue: timeframe })}
        </Badge>
        <Badge size="sm" variant="subtle" colorPalette="purple">
          ×{weight.toFixed(2)}
        </Badge>
      </HStack>
      <Text fontSize="xs" color="fg.muted">
        {t(`confluence.ops.${op}`, { defaultValue: op })} {thresholdText(threshold)}
        {indicator && !INDICATOR_CATALOG[indicator.catalogType] && (
          <Text as="span" ml={2} color="red.fg">
            {t('confluence.editor.unknownCatalog')}
          </Text>
        )}
      </Text>
    </Stack>
  );
};

export const ConfluenceConditionCard = ({
  condition,
  indicator,
  isFirst,
  isLast,
  isSaving,
  onToggle,
  onMove,
  onEdit,
  onDelete,
}: ConfluenceConditionCardProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box
      p={2}
      bg="bg.muted"
      borderRadius="md"
      borderLeft="3px solid"
      borderColor={condition.tier === 'required' ? 'trading.warning' : 'trading.info'}
      opacity={condition.enabled ? 1 : 0.5}
    >
      <Flex justify="space-between" align="center" gap={2}>
        <ConditionSummary condition={condition} indicator={indicator} />

        <HStack gap={1}>
          <Switch checked={condition.enabled} onCheckedChange={onToggle} size="sm" />
          <MoveButton label={t('confluence.editor.moveUp')} icon={<LuChevronUp />} isDisabled={isFirst || isSaving} onClick={() => onMove(-1)} />
          <MoveButton label={t('confluence.editor.moveDown')} icon={<LuChevronDown />} isDisabled={isLast || isSaving} onClick={() => onMove(1)} />
          <IconButton size="2xs" variant="ghost" aria-label={t('common.edit')} onClick={onEdit} disabled={isSaving}>
            <LuPencil />
          </IconButton>
          <IconButton size="2xs" variant="ghost" colorPalette="red" aria-label={t('common.delete')} onClick={onDelete} disabled={isSaving}>
            <LuTrash2 />
          </IconButton>
        </HStack>
      </Flex>
    </Box>
  );
};
