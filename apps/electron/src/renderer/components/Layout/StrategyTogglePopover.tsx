import { Flex, Text } from '@chakra-ui/react';
import {
  Button,
  Popover,
  PopoverList,
  PopoverListHeader,
  PopoverToggleItem,
  TooltipWrapper,
} from '@renderer/components/ui';
import { TestedTimeframesBadge } from '@renderer/components/Trading/TestedTimeframesBadge';
import { useStrategyCatalog, useStrategyName } from '@renderer/hooks/useStrategyName';
import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { useStrategyStore } from '@renderer/store/strategyStore';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTarget } from 'react-icons/lu';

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
          <TooltipWrapper label={t('chart.strategies.configure')} showArrow placement="bottom" isDisabled={isOpen}>
            <Button
              aria-label={t('chart.strategies.configure')}
              size="2xs"
              variant="outline"
              color="fg.muted"
              fontWeight="medium"
              gap={1.5}
              data-testid="toolbar-strategies-button"
            >
              <LuTarget />
              {t('chart.strategies.title')}
            </Button>
          </TooltipWrapper>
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
