import { Flex, HStack, Stack } from '@chakra-ui/react';
import type { PatternCategory } from '@marketmind/trading-core';
import { UserPatternDialogs, type UserPatternDialog } from '@renderer/components/Patterns/UserPatternDialogs';
import { PopoverSectionLabel, PopoverToggleItem } from '@renderer/components/ui';
import { useUserPatterns, type UserPattern } from '@renderer/hooks/useUserPatterns';
import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { usePatternStore } from '@renderer/store/patternStore';
import { groupByCategory, type CategoryGroup } from '@renderer/utils/groupByCategory';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuFlag, LuPencil, LuTrash2 } from 'react-icons/lu';
import { RowAction } from './RowAction';
import { EnabledCountWithNew, ToolbarPopover, type ToolbarPopoverTrigger } from './ToolbarPopover';

const CATEGORY_ORDER: PatternCategory[] = ['reversal-single', 'reversal-multi', 'continuation', 'indecision'];

const groupPatterns = (patterns: UserPattern[]): CategoryGroup<PatternCategory, UserPattern>[] =>
  groupByCategory(patterns, {
    order: CATEGORY_ORDER,
    categoryOf: ({ definition }) => definition.category,
    titleKeyPrefix: 'chart.patterns.categories',
  });

const SENTIMENT_DOT_COLOR: Record<UserPattern['definition']['sentiment'], string> = {
  bullish: 'trading.profit',
  bearish: 'trading.loss',
  neutral: 'fg.muted',
};

export const PatternTogglePopover = memo((trigger: ToolbarPopoverTrigger) => {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<UserPatternDialog | null>(null);
  const { patterns, isLoading, duplicate } = useUserPatterns();

  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);
  const enabledIds = usePatternStore((s) => (focusedPanelId ? s.enabledIdsByPanelId[focusedPanelId] : undefined));
  const enabledSet = useMemo(() => new Set(enabledIds ?? []), [enabledIds]);
  const groups = useMemo(() => groupPatterns(patterns), [patterns]);

  const emptyMessage = [
    { applies: !focusedPanelId, message: t('chart.layers.noFocusedChart') },
    { applies: isLoading, message: t('common.loading') },
    { applies: groups.length === 0, message: t('chart.patterns.empty') },
  ].find(({ applies }) => applies)?.message;

  const toggleOnFocusedPanel = (patternId: string): void => {
    if (!focusedPanelId) return;
    usePatternStore.getState().toggleForPanel(focusedPanelId, patternId);
    if (!enabledSet.has(patternId)) useChartLayersStore.getState().setFlag(focusedPanelId, 'candlePatterns', true);
  };

  return (
    <>
      <ToolbarPopover
        {...trigger}
        icon={<LuFlag />}
        title={t('chart.patterns.title')}
        tooltip={t('chart.patterns.configure')}
        width="380px"
        maxH="600px"
        action={
          <EnabledCountWithNew
            enabled={enabledSet.size}
            total={patterns.length}
            newLabel={t('chart.patterns.new')}
            onNew={() => setDialog({ kind: 'create' })}
          />
        }
        emptyMessage={emptyMessage}
      >
        {groups.map((group) => (
          <Stack key={group.category} gap={1}>
            <PopoverSectionLabel>{t(group.titleKey)}</PopoverSectionLabel>
            {group.items.map((pattern) => (
              <PopoverToggleItem
                key={pattern.id}
                label={pattern.label}
                checked={enabledSet.has(pattern.id)}
                onCheckedChange={() => toggleOnFocusedPanel(pattern.id)}
                icon={
                  <Flex
                    w="6px"
                    h="6px"
                    borderRadius="full"
                    bg={SENTIMENT_DOT_COLOR[pattern.definition.sentiment]}
                  />
                }
                trailing={
                  <HStack gap={0.5}>
                    <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={() => setDialog({ kind: 'edit', pattern })} />
                    <RowAction label={t('common.duplicate')} icon={<LuCopy />} onClick={() => { void duplicate.mutateAsync({ id: pattern.id }); }} />
                    {pattern.isCustom && (
                      <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={() => setDialog({ kind: 'delete', pattern })} isDestructive />
                    )}
                  </HStack>
                }
              />
            ))}
          </Stack>
        ))}
      </ToolbarPopover>

      <UserPatternDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
});

PatternTogglePopover.displayName = 'PatternTogglePopover';
