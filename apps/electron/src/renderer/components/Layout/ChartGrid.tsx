import { Box } from '@chakra-ui/react';
import { GridLayout, useContainerWidth } from 'react-grid-layout';
import type { Layout, LayoutItem } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo, useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { ChartGridPanel } from './ChartGridPanel';
import { NamedPanelRenderer } from './NamedPanelRenderer';
import type { GridPanelConfig } from '@shared/types/layout';
import { DEFAULT_GRID_COLS, DEFAULT_ROW_HEIGHT, GRID_MARGIN, GRID_CONTAINER_PADDING, isChartPanel } from '@shared/types/layout';

const buildLayoutItem = (panel: GridPanelConfig): LayoutItem => ({
  i: panel.id,
  x: panel.gridPosition.x,
  y: panel.gridPosition.y,
  w: panel.gridPosition.w,
  h: panel.gridPosition.h,
});

const GRID_STYLES = {
  '&.grid--locked .react-resizable-handle': {
    display: 'none',
  },
  '&.grid--locked .panel-drag-handle': {
    cursor: 'default',
  },
  '&.grid--edit-mode .react-resizable-handle': {
    width: '24px',
    height: '24px',
    padding: '0 4px 4px 0',
    opacity: 0.7,
    backgroundImage: "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><path d='M11 11L11 3L9 3L9 9L3 9L3 11Z' fill='white' opacity='0.95'/></svg>\")",
    backgroundSize: '12px 12px',
    backgroundPosition: 'bottom right',
    backgroundRepeat: 'no-repeat',
    filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.7))',
    zIndex: 101,
    transition: 'opacity 0.15s, filter 0.15s',
  },
  '&.grid--edit-mode .react-resizable-handle:hover': {
    opacity: 1,
    filter: 'drop-shadow(0 0 3px rgba(255,255,255,0.6))',
  },
};

const maximizedItemOf = ({ id }: GridPanelConfig, containerHeight: number): LayoutItem => {
  const rowsThatFit = Math.floor(containerHeight / (DEFAULT_ROW_HEIGHT + GRID_MARGIN[1]));
  return { i: id, x: 0, y: 0, w: DEFAULT_GRID_COLS, h: Math.max(1, rowsThatFit), static: true };
};

const isAt = ({ gridPosition }: GridPanelConfig, { x, y, w, h }: LayoutItem): boolean =>
  gridPosition.x === x && gridPosition.y === y && gridPosition.w === w && gridPosition.h === h;

const useHeightOf = (elementRef: RefObject<HTMLElement | null>): number => {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setHeight(entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [elementRef]);
  return height;
};

function ChartGridComponent() {
  const symbolTabs = useLayoutStore(s => s.symbolTabs);
  const activeSymbolTabId = useLayoutStore(s => s.activeSymbolTabId);
  const activeLayoutId = useLayoutStore(s => s.activeLayoutId);
  const layoutPresets = useLayoutStore(s => s.layoutPresets);
  const activeTab = useMemo(
    () => symbolTabs.find(t => t.id === activeSymbolTabId),
    [symbolTabs, activeSymbolTabId],
  );
  const activeLayout = useMemo(
    () => layoutPresets.find(l => l.id === activeLayoutId),
    [activeLayoutId, layoutPresets],
  );
  const gridEditMode = useLayoutStore(s => s.gridEditMode);
  const updatePanelGridPosition = useLayoutStore(s => s.updatePanelGridPosition);
  const setFocusedPanel = useLayoutStore(s => s.setFocusedPanel);
  const focusedPanelId = useLayoutStore(s => s.focusedPanelId);

  const { width: containerWidth, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });

  const containerHeight = useHeightOf(containerRef);

  const maximizedPanel = useMemo(
    () => activeLayout?.grid.find(p => p.windowState === 'maximized'),
    [activeLayout],
  );

  const visiblePanels = useMemo(
    () => activeLayout?.grid.filter(p => p.windowState !== 'minimized') ?? [],
    [activeLayout],
  );

  const gridLayout = useMemo(
    (): Layout => (maximizedPanel ? [maximizedItemOf(maximizedPanel, containerHeight)] : visiblePanels.map(buildLayoutItem)),
    [maximizedPanel, visiblePanels, containerHeight],
  );

  const handleLayoutChange = useCallback(
    (layout: Layout) => {
      if (!activeLayout || maximizedPanel) return;
      for (const item of layout) {
        const panel = activeLayout.grid.find(p => p.id === item.i);
        if (!panel || isAt(panel, item)) continue;
        const { x, y, w, h } = item;
        updatePanelGridPosition(activeLayout.id, item.i, { x, y, w, h });
      }
    },
    [activeLayout, maximizedPanel, updatePanelGridPosition],
  );

  const isSinglePanel = visiblePanels.length === 1;
  useEffect(() => {
    if (!isSinglePanel) return;
    const singleId = visiblePanels[0]?.id;
    if (singleId && focusedPanelId !== singleId) setFocusedPanel(singleId);
  }, [isSinglePanel, visiblePanels, focusedPanelId, setFocusedPanel]);

  if (!activeLayout || !activeTab) return null;

  const panelsToRender = maximizedPanel ? [maximizedPanel] : visiblePanels;

  return (
    <Box
      ref={containerRef}
      className={gridEditMode ? 'grid--edit-mode' : 'grid--locked'}
      w="100%"
      h="100%"
      overflowX="hidden"
      overflowY={maximizedPanel ? 'hidden' : 'auto'}
      position="relative"
      css={GRID_STYLES}
    >
      {mounted && containerWidth > 0 && (
        <GridLayout
          layout={gridLayout}
          width={containerWidth}
          gridConfig={{
            cols: DEFAULT_GRID_COLS,
            rowHeight: DEFAULT_ROW_HEIGHT,
            margin: GRID_MARGIN,
            containerPadding: GRID_CONTAINER_PADDING,
          }}
          dragConfig={{
            enabled: gridEditMode && !maximizedPanel,
            handle: '.panel-drag-handle',
          }}
          resizeConfig={{
            enabled: gridEditMode && !maximizedPanel,
            handles: ['s', 'e', 'se', 'sw', 'w', 'n', 'ne', 'nw'],
          }}
          onLayoutChange={handleLayoutChange}
        >
          {panelsToRender.map(panel => (
            <Box key={panel.id} h="100%">
              {isChartPanel(panel) ? (
                <ChartGridPanel
                  panelConfig={panel}
                  symbol={activeTab.symbol}
                  marketType={activeTab.marketType}
                  layoutId={activeLayout.id}
                  isSinglePanel={isSinglePanel}
                />
              ) : (
                <NamedPanelRenderer
                  panelConfig={panel}
                  layoutId={activeLayout.id}
                />
              )}
            </Box>
          ))}
        </GridLayout>
      )}
    </Box>
  );
}

export const ChartGrid = memo(ChartGridComponent);
