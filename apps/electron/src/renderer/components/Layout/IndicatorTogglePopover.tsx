import { HStack, Stack } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import { PopoverSectionLabel, PopoverToggleItem } from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import { useIndicatorStore } from '@renderer/store/indicatorStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuGauge, LuPencil, LuTrash2 } from 'react-icons/lu';
import { groupIndicators } from '../Indicators/indicatorCategories';
import { UserIndicatorDialogs, type UserIndicatorDialog } from '../Indicators/UserIndicatorDialogs';
import { RowAction } from './RowAction';
import { EnabledCountWithNew, ToolbarPopover, type ToolbarPopoverTrigger } from './ToolbarPopover';

export const IndicatorTogglePopover = memo((trigger: ToolbarPopoverTrigger) => {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<UserIndicatorDialog | null>(null);
  const { indicators } = useUserIndicators();
  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);
  const instances = useIndicatorStore((s) => s.instances);
  const groups = useMemo(() => groupIndicators(indicators), [indicators]);

  const activeIds = useMemo(
    () => new Set(instances.filter(({ panelId }) => focusedPanelId && panelId === focusedPanelId).map(({ userIndicatorId }) => userIndicatorId)),
    [instances, focusedPanelId],
  );

  const toggleOnFocusedPanel = ({ id, catalogType, params }: UserIndicator): void => {
    if (!focusedPanelId) return;
    const { addInstance, removeInstancesByUserIndicatorId } = useIndicatorStore.getState();
    if (activeIds.has(id)) removeInstancesByUserIndicatorId(id, focusedPanelId);
    else addInstance({ userIndicatorId: id, catalogType, params, visible: true, panelId: focusedPanelId });
  };

  return (
    <>
      <ToolbarPopover
        {...trigger}
        icon={<LuGauge />}
        title={t('chart.indicators.title')}
        tooltip={t('chart.indicators.configure')}
        width="360px"
        maxH="600px"
        action={
          <EnabledCountWithNew
            enabled={indicators.filter(({ id }) => activeIds.has(id)).length}
            total={indicators.length}
            newLabel={t('settings.indicators.new')}
            onNew={() => setDialog({ kind: 'create' })}
          />
        }
      >
        {groups.map((group) => (
          <Stack key={group.category} gap={1}>
            <PopoverSectionLabel>{t(group.titleKey)}</PopoverSectionLabel>
            {group.items.map((indicator) => (
              <PopoverToggleItem
                key={indicator.id}
                label={indicator.label}
                checked={activeIds.has(indicator.id)}
                onCheckedChange={() => toggleOnFocusedPanel(indicator)}
                trailing={
                  <HStack gap={0.5}>
                    <RowAction label={t('common.edit')} icon={<LuPencil />} onClick={() => setDialog({ kind: 'edit', indicator })} />
                    <RowAction label={t('common.delete')} icon={<LuTrash2 />} onClick={() => setDialog({ kind: 'delete', indicator })} isDestructive />
                  </HStack>
                }
              />
            ))}
          </Stack>
        ))}
      </ToolbarPopover>

      <UserIndicatorDialogs dialog={dialog} onClose={() => setDialog(null)} />
    </>
  );
});

IndicatorTogglePopover.displayName = 'IndicatorTogglePopover';
