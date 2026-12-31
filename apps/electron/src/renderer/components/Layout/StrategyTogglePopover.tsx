import { PopoverToggleItem } from '@renderer/components/ui';
import { TestedTimeframesBadge } from '@renderer/components/Trading/TestedTimeframesBadge';
import { useStrategyCatalog, useStrategyName } from '@renderer/hooks/useStrategyName';
import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { useStrategyStore } from '@renderer/store/strategyStore';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTarget } from 'react-icons/lu';
import { EnabledCount, ToolbarPopover } from './ToolbarPopover';

const NO_STRATEGIES: NonNullable<ReturnType<typeof useStrategyCatalog>['data']> = [];

export const StrategyTogglePopover = memo(() => {
  const { t } = useTranslation();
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
    <ToolbarPopover
      icon={<LuTarget />}
      title={t('chart.strategies.title')}
      tooltip={t('chart.strategies.configure')}
      testId="toolbar-strategies-button"
      width="340px"
      maxH="600px"
      action={<EnabledCount enabled={activeCount} total={catalog.length} />}
      emptyMessage={emptyMessage}
    >
      {catalog.map(({ id, testedTimeframes }) => (
        <PopoverToggleItem
          key={id}
          label={strategyName(id)}
          trailing={<TestedTimeframesBadge timeframes={testedTimeframes} />}
          checked={enabledIds?.includes(id) ?? false}
          onCheckedChange={() => handleToggle(id)}
          data-testid={`strategies-toggle-${id}`}
        />
      ))}
    </ToolbarPopover>
  );
});

StrategyTogglePopover.displayName = 'StrategyTogglePopover';
