import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { PatternCategory, PatternDefinition } from '@marketmind/trading-core';
import {
  Button,
  ConfirmationDialog,
  Popover,
  PopoverList,
  PopoverListHeader,
  PopoverSectionLabel,
  PopoverToggleItem,
} from '@renderer/components/ui';
import { PatternConfigDialog } from '@renderer/components/Patterns/PatternConfigDialog';
import { useUserPatterns, type UserPattern } from '@renderer/hooks/useUserPatterns';
import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { usePatternStore } from '@renderer/store/patternStore';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCopy, LuFlag, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu';
import { groupByCategory, type CategoryGroup } from '@renderer/utils/groupByCategory';
import { PopoverButton, type TriggerPlacement, type TriggerVariant } from './PopoverButton';
import { RowAction } from './RowAction';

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

type DialogState =
  | { kind: 'closed' }
  | { kind: 'create' }
  | { kind: 'edit'; pattern: UserPattern };

export interface PatternTogglePopoverProps {
  triggerVariant?: TriggerVariant;
  popoverPlacement?: TriggerPlacement;
}

export const PatternTogglePopover = memo(({ triggerVariant = 'labeled', popoverPlacement = 'bottom-start' }: PatternTogglePopoverProps = {}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'closed' });
  const [confirmDelete, setConfirmDelete] = useState<UserPattern | null>(null);

  const { patterns, isLoading, create, update, duplicate, remove } = useUserPatterns();

  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);
  const enabledIds = usePatternStore((s) => (focusedPanelId ? s.enabledIdsByPanelId[focusedPanelId] : undefined));
  const toggleForPanel = usePatternStore((s) => s.toggleForPanel);
  const setLayerFlag = useChartLayersStore((s) => s.setFlag);

  const enabledSet = useMemo(() => new Set(enabledIds ?? []), [enabledIds]);
  const groups = useMemo(() => groupPatterns(patterns), [patterns]);
  const totalCount = patterns.length;
  const activeCount = enabledSet.size;

  const emptyMessage = [
    { applies: !focusedPanelId, message: t('chart.layers.noFocusedChart') },
    { applies: isLoading, message: t('common.loading') },
    { applies: groups.length === 0, message: t('chart.patterns.empty') },
  ].find(({ applies }) => applies)?.message;

  const handleToggle = useCallback(
    (p: UserPattern) => {
      if (!focusedPanelId) return;
      toggleForPanel(focusedPanelId, p.id);
      if (!enabledSet.has(p.id)) setLayerFlag(focusedPanelId, 'candlePatterns', true);
    },
    [enabledSet, focusedPanelId, setLayerFlag, toggleForPanel],
  );

  const handleSubmit = useCallback(
    async (definition: PatternDefinition) => {
      if (dialog.kind === 'create') {
        await create.mutateAsync({ definition });
      } else if (dialog.kind === 'edit') {
        await update.mutateAsync({ id: dialog.pattern.id, definition });
      }
      setDialog({ kind: 'closed' });
    },
    [dialog, create, update],
  );

  const handleDuplicate = useCallback(async (p: UserPattern) => {
    await duplicate.mutateAsync({ id: p.id });
  }, [duplicate]);

  const handleConfirmDelete = useCallback(async () => {
    if (!confirmDelete) return;
    await remove.mutateAsync({ id: confirmDelete.id });
    setConfirmDelete(null);
  }, [confirmDelete, remove]);

  return (
    <>
      <Popover
        open={isOpen}
        onOpenChange={(e) => setIsOpen(e.open)}
        showArrow={false}
        width="380px"
        positioning={{ placement: popoverPlacement, offset: { mainAxis: 8 } }}
        trigger={
          <Flex>
            <PopoverButton
              variant={triggerVariant}
              placement={popoverPlacement}
              icon={<LuFlag />}
              title={t('chart.patterns.title')}
              tooltip={t('chart.patterns.configure')}
              isOpen={isOpen}
            />
          </Flex>
        }
      >
        <PopoverList p={2} maxH="600px">
          <PopoverListHeader
            title={t('chart.patterns.title')}
            action={
              <HStack gap={2}>
                <Text fontSize="xs" color="fg.muted">
                  {activeCount}/{totalCount}
                </Text>
                <Button
                  size="2xs"
                  variant="outline"
                  color="fg.muted"
                  onClick={() => setDialog({ kind: 'create' })}
                >
                  <LuPlus />
                  {t('chart.patterns.new')}
                </Button>
              </HStack>
            }
          />
          {emptyMessage ? (
            <Text fontSize="xs" color="fg.muted" py={2} textAlign="center">
              {emptyMessage}
            </Text>
          ) : (
            groups.map((group) => (
              <Stack key={group.category} gap={1}>
                <PopoverSectionLabel>{t(group.titleKey)}</PopoverSectionLabel>
                {group.items.map((p) => (
                  <PopoverToggleItem
                    key={p.id}
                    label={p.label}
                    checked={enabledSet.has(p.id)}
                    onCheckedChange={() => handleToggle(p)}
                    icon={
                      <Flex
                        w="6px"
                        h="6px"
                        borderRadius="full"
                        bg={SENTIMENT_DOT_COLOR[p.definition.sentiment]}
                      />
                    }
                    trailing={
                      <HStack gap={0.5}>
                        <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={() => setDialog({ kind: 'edit', pattern: p })} />
                        <RowAction label={t('common.duplicate')} icon={<LuCopy />} onClick={() => { void handleDuplicate(p); }} />
                        {p.isCustom && (
                          <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={() => setConfirmDelete(p)} isDestructive />
                        )}
                      </HStack>
                    }
                  />
                ))}
              </Stack>
            ))
          )}
        </PopoverList>
      </Popover>

      <PatternConfigDialog
        isOpen={dialog.kind !== 'closed'}
        onClose={() => setDialog({ kind: 'closed' })}
        mode={dialog.kind === 'edit' ? 'edit' : 'create'}
        {...(dialog.kind === 'edit' ? { pattern: dialog.pattern } : {})}
        isLoading={create.isPending || update.isPending}
        onSubmit={(def) => { void handleSubmit(def); }}
      />

      <ConfirmationDialog
        isOpen={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => { void handleConfirmDelete(); }}
        title={t('chart.patterns.deleteTitle')}
        description={t('chart.patterns.deleteDescription', { label: confirmDelete?.label ?? '' })}
        isDestructive
        isLoading={remove.isPending}
      />
    </>
  );
});

PatternTogglePopover.displayName = 'PatternTogglePopover';
