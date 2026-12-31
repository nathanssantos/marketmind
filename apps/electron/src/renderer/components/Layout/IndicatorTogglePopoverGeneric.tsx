import { Flex, HStack, Stack, Text } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import {
  Button,
  Popover,
  PopoverList,
  PopoverListHeader,
  PopoverSectionLabel,
  PopoverToggleItem,
} from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import { useIndicatorStore } from '@renderer/store/indicatorStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuGauge, LuPencil, LuPlus, LuTrash2 } from 'react-icons/lu';
import { useShallow } from 'zustand/shallow';
import { groupIndicators } from '../Indicators/indicatorCategories';
import { UserIndicatorDialogs, type UserIndicatorDialog } from '../Indicators/UserIndicatorDialogs';
import { PopoverButton, type TriggerPlacement, type TriggerVariant } from './PopoverButton';
import { RowAction } from './RowAction';

export interface IndicatorTogglePopoverGenericProps {
  activeUserIndicatorIdsOverride?: string[];
  onToggleUserIndicatorOverride?: (userIndicatorId: string) => void;
  triggerVariant?: TriggerVariant;
  popoverPlacement?: TriggerPlacement;
}

export const IndicatorTogglePopoverGeneric = memo(
  ({
    activeUserIndicatorIdsOverride,
    onToggleUserIndicatorOverride,
    triggerVariant = 'icon',
    popoverPlacement = 'right-start',
  }: IndicatorTogglePopoverGenericProps = {}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [dialog, setDialog] = useState<UserIndicatorDialog | null>(null);
  const isOverrideMode = activeUserIndicatorIdsOverride !== undefined && onToggleUserIndicatorOverride !== undefined;

  const { indicators } = useUserIndicators();

  const { instances, addInstance, removeInstancesByUserIndicatorId } = useIndicatorStore(
    useShallow((s) => ({
      instances: s.instances,
      addInstance: s.addInstance,
      removeInstancesByUserIndicatorId: s.removeInstancesByUserIndicatorId,
    })),
  );

  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);

  const panelInstances = useMemo(
    () => (focusedPanelId ? instances.filter((i) => i.panelId === focusedPanelId) : []),
    [instances, focusedPanelId],
  );

  const activeIds = useMemo(
    () => new Set(activeUserIndicatorIdsOverride ?? panelInstances.map(({ userIndicatorId }) => userIndicatorId)),
    [activeUserIndicatorIdsOverride, panelInstances],
  );

  const groups = useMemo(() => groupIndicators(indicators), [indicators]);

  const handleToggle = useCallback(
    (ui: UserIndicator, isActive: boolean) => {
      if (isOverrideMode) {
        onToggleUserIndicatorOverride(ui.id);
        return;
      }
      if (!focusedPanelId) return;
      if (isActive) {
        removeInstancesByUserIndicatorId(ui.id, focusedPanelId);
        return;
      }
      addInstance({
        userIndicatorId: ui.id,
        catalogType: ui.catalogType,
        params: ui.params,
        visible: true,
        panelId: focusedPanelId,
      });
    },
    [addInstance, removeInstancesByUserIndicatorId, isOverrideMode, onToggleUserIndicatorOverride, focusedPanelId],
  );

  const totalCount = indicators.length;
  const activeCount = indicators.filter(({ id }) => activeIds.has(id)).length;

  return (
    <>
      <Popover
        open={isOpen}
        onOpenChange={(e) => setIsOpen(e.open)}
        showArrow={false}
        width="360px"
        positioning={{ placement: popoverPlacement, offset: { mainAxis: 8 } }}
        trigger={
          <Flex>
            <PopoverButton
              variant={triggerVariant}
              placement={popoverPlacement}
              icon={<LuGauge />}
              title={t('chart.indicators.title')}
              tooltip={t('chart.indicators.configure')}
              isOpen={isOpen}
            />
          </Flex>
        }
      >
        <PopoverList p={2} maxH="600px">
          <PopoverListHeader
            title={t('chart.indicators.title')}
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
                  {t('settings.indicators.new')}
                </Button>
              </HStack>
            }
          />
          {groups.map((group) => (
            <Stack key={group.category} gap={1}>
              <PopoverSectionLabel>{t(group.titleKey)}</PopoverSectionLabel>
              {group.items.map((ui) => {
                const isActive = activeIds.has(ui.id);
                return (
                  <PopoverToggleItem
                    key={ui.id}
                    label={ui.label}
                    checked={isActive}
                    onCheckedChange={() => handleToggle(ui, isActive)}
                    trailing={
                      <HStack gap={0.5}>
                        <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={() => setDialog({ kind: 'edit', indicator: ui })} />
                        <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={() => setDialog({ kind: 'delete', indicator: ui })} isDestructive />
                      </HStack>
                    }
                  />
                );
              })}
            </Stack>
          ))}
        </PopoverList>
      </Popover>

      <UserIndicatorDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
  },
);

IndicatorTogglePopoverGeneric.displayName = 'IndicatorTogglePopoverGeneric';
