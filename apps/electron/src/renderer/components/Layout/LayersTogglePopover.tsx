import { Button, PopoverToggleItem } from '@renderer/components/ui';
import { isLayerAvailable, useChartLayerFlags, useChartLayersStore, type ChartLayerFlags } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuLayers, LuPencil, LuActivity, LuChartLine, LuFlame, LuFlag, LuTarget } from 'react-icons/lu';
import { ToolbarPopover } from './ToolbarPopover';

interface LayerRow {
  key: keyof ChartLayerFlags;
  icon: React.ReactNode;
  labelKey: string;
}

const LAYER_ROWS: LayerRow[] = [
  { key: 'drawings', icon: <LuPencil />, labelKey: 'chart.layers.drawings' },
  { key: 'indicators', icon: <LuActivity />, labelKey: 'chart.layers.indicators' },
  { key: 'candlePatterns', icon: <LuFlag />, labelKey: 'chart.layers.candlePatterns' },
  { key: 'setupMarkers', icon: <LuTarget />, labelKey: 'chart.layers.setupMarkers' },
  { key: 'orderLines', icon: <LuChartLine />, labelKey: 'chart.layers.orderLines' },
  { key: 'heatmap', icon: <LuFlame />, labelKey: 'chart.layers.heatmap' },
];

export const LayersTogglePopover = memo(() => {
  const { t } = useTranslation();

  const focusedPanelId = useLayoutStore((s) => s.focusedPanelId);
  const flags = useChartLayerFlags(focusedPanelId ?? '');
  const toggleFlag = useChartLayersStore((s) => s.toggleFlag);
  const marketType = useLayoutStore((s) => s.getActiveTab()?.marketType);
  const visibleRows = useMemo(() => LAYER_ROWS.filter((row) => isLayerAvailable(row.key, marketType)), [marketType]);

  const setAll = useCallback(
    (visible: boolean) => {
      if (!focusedPanelId) return;
      for (const row of visibleRows) {
        useChartLayersStore.getState().setFlag(focusedPanelId, row.key, visible);
      }
    },
    [focusedPanelId, visibleRows],
  );

  const allOn = !!focusedPanelId && visibleRows.every((row) => flags[row.key]);

  return (
    <ToolbarPopover
      icon={<LuLayers />}
      title={t('chart.layers.title')}
      tooltip={t('chart.layers.configure')}
      testId="toolbar-layers-button"
      width="320px"
      action={
        <Button
          size="2xs"
          variant="ghost"
          disabled={!focusedPanelId}
          onClick={() => setAll(!allOn)}
        >
          {allOn ? t('chart.layers.hideAll') : t('chart.layers.showAll')}
        </Button>
      }
      emptyMessage={focusedPanelId ? undefined : t('chart.layers.noFocusedChart')}
    >
      {focusedPanelId && visibleRows.map((row) => (
        <PopoverToggleItem
          key={row.key}
          icon={row.icon}
          label={t(row.labelKey)}
          checked={flags[row.key]}
          onCheckedChange={() => toggleFlag(focusedPanelId, row.key)}
          data-testid={`layers-toggle-${row.key}`}
        />
      ))}
    </ToolbarPopover>
  );
});

LayersTogglePopover.displayName = 'LayersTogglePopover';
