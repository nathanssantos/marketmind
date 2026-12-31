import { Flex, Text } from '@chakra-ui/react';
import { Popover, PopoverList, PopoverListHeader, PopoverToggleItem } from '@renderer/components/ui';
import { TestedTimeframesBadge } from '@renderer/components/Trading/TestedTimeframesBadge';
import { useStrategyCatalog, useStrategyName } from '@renderer/hooks/useStrategyName';
import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { useStrategyStore } from '@renderer/store/strategyStore';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTarget } from 'react-icons/lu';
import { PopoverButton } from './PopoverButton';

const NO_STRATEGIES: NonNullable<ReturnType<typeof useStrategyCatalog>['data']> = [];

export const StrategyTogglePopover = memo(() => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const { data, isLoading } = useStrategyCatalog();
  const catalog = data ?? NO_STRATEGIES;
  const strategyName = useStrategyName();

  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);
  const enabledIds = useStrategyStore((s) => (focusedPanelId ? s.enabledIdsByPanelId[focusedPanelId] : undefined));
  const toggleForPanel = useStrategyStore((s) => s.toggleForPanel);
  const setLayerFlag = useChartLayersStore((s) => s.setFlag);

  const activeCount = catalog.filter(({ id }) => enabledIds?.includes(id)).length;

  const handleToggle = (strategyId: string): void => {
    if (!focusedPanelId) return;
    toggleForPanel(focusedPanelId, strategyId);
    if (!enabledIds?.includes(strategyId)) setLayerFlag(focusedPanelId, 'setupMarkers', true);
  };

  const emptyMessage = [
    { applies: !focusedPanelId, message: t('chart.layers.noFocusedChart') },
    { applies: isLoading, message: t('common.loading') },
    { applies: catalog.length === 0, message: t('chart.strategies.empty') },
  ].find(({ applies }) => applies)?.message;

  return (
    <Popover
      open={isOpen}
      onOpenChange={(e) => setIsOpen(e.open)}
      showArrow={false}
      width="340px"
      positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
      trigger={
        <Flex>
          <PopoverButton
            variant="labeled"
            placement="bottom-start"
            icon={<LuTarget />}
            title={t('chart.strategies.title')}
            tooltip={t('chart.strategies.configure')}
            isOpen={isOpen}
            testId="toolbar-strategies-button"
          />
        </Flex>
      }
    >
      <PopoverList p={2} maxH="600px">
        <PopoverListHeader
          title={t('chart.strategies.title')}
          action={
            <Text fontSize="xs" color="fg.muted">
              {activeCount}/{catalog.length}
            </Text>
          }
        />
        {emptyMessage ? (
          <Text fontSize="xs" color="fg.muted" py={2} textAlign="center">
            {emptyMessage}
          </Text>
        ) : (
          catalog.map(({ id, testedTimeframes }) => (
            <PopoverToggleItem
              key={id}
              label={strategyName(id)}
              trailing={<TestedTimeframesBadge timeframes={testedTimeframes} />}
              checked={enabledIds?.includes(id) ?? false}
              onCheckedChange={() => handleToggle(id)}
              data-testid={`strategies-toggle-${id}`}
            />
          ))
        )}
      </PopoverList>
    </Popover>
  );
});

StrategyTogglePopover.displayName = 'StrategyTogglePopover';
