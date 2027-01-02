import { TRADING_RAIL_ROWS, type GridPanelConfig, type GridPosition, type LayoutPreset } from '@shared/types/layout';

export const scalePosition = (pos: GridPosition, fx: number, fy: number): GridPosition => ({
  x: Math.round(pos.x * fx),
  y: Math.round(pos.y * fy),
  w: Math.round(pos.w * fx),
  h: Math.round(pos.h * fy),
});

const GRID_GRANULARITY_VERSION = 2;
const COLS_PER_OLD_COL = 16;
const ROWS_PER_OLD_ROW = 4;

export const migrateGridGranularity = (
  presets: LayoutPreset[],
  fromVersion: number,
): LayoutPreset[] => {
  if (fromVersion >= GRID_GRANULARITY_VERSION) return presets;
  return presets.map((preset) => ({
    ...preset,
    grid: preset.grid.map((panel) => ({
      ...panel,
      gridPosition: scalePosition(panel.gridPosition, COLS_PER_OLD_COL, ROWS_PER_OLD_ROW),
      ...(panel.savedGridPosition && {
        savedGridPosition: scalePosition(panel.savedGridPosition, COLS_PER_OLD_COL, ROWS_PER_OLD_ROW),
      }),
    })),
  }));
};

const MIN_ROWS_LEFT_BELOW_TICKET = 8;
const TICKET_HEIGHT_GRID_VERSION = 3;

const overlapsHorizontally = (a: GridPosition, b: GridPosition): boolean => a.x < b.x + b.w && b.x < a.x + a.w;

const growTicketInGrid = (grid: GridPanelConfig[]): GridPanelConfig[] => {
  const ticket = grid.find((panel) => panel.kind === 'ticket');
  if (!ticket || ticket.gridPosition.h >= TRADING_RAIL_ROWS.ticket) return grid;

  const ticketBottom = ticket.gridPosition.y + ticket.gridPosition.h;
  const below = grid.find((panel) => panel.id !== ticket.id
    && panel.gridPosition.y === ticketBottom
    && overlapsHorizontally(panel.gridPosition, ticket.gridPosition));
  const wanted = TRADING_RAIL_ROWS.ticket - ticket.gridPosition.h;
  const taken = below ? Math.max(0, Math.min(wanted, below.gridPosition.h - MIN_ROWS_LEFT_BELOW_TICKET)) : wanted;
  if (taken === 0) return grid;

  return grid.map((panel) => {
    if (panel.id === ticket.id) return { ...panel, gridPosition: { ...panel.gridPosition, h: panel.gridPosition.h + taken } };
    if (panel.id === below?.id) return { ...panel, gridPosition: { ...panel.gridPosition, y: panel.gridPosition.y + taken, h: panel.gridPosition.h - taken } };
    return panel;
  });
};

export const migrateTicketHeight = (presets: LayoutPreset[], fromVersion: number): LayoutPreset[] => {
  if (fromVersion >= TICKET_HEIGHT_GRID_VERSION) return presets;
  return presets.map((preset) => ({ ...preset, grid: growTicketInGrid(preset.grid) }));
};

const CONDITIONS_PANEL_KINDS = ['confluence', 'checklist'];

const isConditionsPanel = ({ kind }: GridPanelConfig): boolean => CONDITIONS_PANEL_KINDS.includes(kind);

const giveConditionsRowsToPortfolio = (grid: GridPanelConfig[]): GridPanelConfig[] => {
  const conditions = grid.find(isConditionsPanel);
  if (!conditions) return grid;

  const { x, w, h: freed } = conditions.gridPosition;
  const others = grid.filter((panel) => !isConditionsPanel(panel));
  const column = others.filter(({ gridPosition }) => gridPosition.x === x && gridPosition.w === w);
  const portfolio = column.find(({ kind }) => kind === 'portfolio');
  if (!portfolio) return others;

  const top = Math.min(portfolio.gridPosition.y, conditions.gridPosition.y);
  const bottom = Math.max(portfolio.gridPosition.y + portfolio.gridPosition.h, conditions.gridPosition.y + freed);
  const between = others.filter(({ gridPosition }) =>
    overlapsHorizontally(gridPosition, conditions.gridPosition) && gridPosition.y < bottom && gridPosition.y + gridPosition.h > top);
  if (between.some((panel) => !column.includes(panel))) return others;

  const stacked = [...between].sort((a, b) => a.gridPosition.y - b.gridPosition.y);
  const shortTicket = stacked.find(({ kind, gridPosition }) => kind === 'ticket' && gridPosition.h < TRADING_RAIL_ROWS.ticket);
  const ticketRows = shortTicket ? Math.min(freed, TRADING_RAIL_ROWS.ticket - shortTicket.gridPosition.h) : 0;
  const extraRows = new Map([[portfolio.id, freed - ticketRows], ...(shortTicket ? [[shortTicket.id, ticketRows] as const] : [])]);

  const moved = new Map<string, GridPosition>();
  let y = top;
  for (const { id, gridPosition } of stacked) {
    const h = gridPosition.h + (extraRows.get(id) ?? 0);
    moved.set(id, { ...gridPosition, y, h });
    y += h;
  }
  return others.map((panel) => ({ ...panel, gridPosition: moved.get(panel.id) ?? panel.gridPosition }));
};

export const removeConditionsPanel = (presets: LayoutPreset[]): LayoutPreset[] =>
  presets.map((preset) => ({ ...preset, grid: giveConditionsRowsToPortfolio(preset.grid) }));

const REMOVED_PANEL_KINDS = new Set<string>(['marketIndicators', 'autoTradingSetup']);
const REMOVED_LAYOUT = { name: 'Auto-Scalping', panelKind: 'autoTradingSetup' };

const dropRemovedLayouts = (presets: LayoutPreset[]): LayoutPreset[] => {
  const kept = presets.filter(({ name, grid }) =>
    name !== REMOVED_LAYOUT.name || !grid.some((panel) => (panel.kind as string) === REMOVED_LAYOUT.panelKind));
  return kept.length > 0 ? kept : presets;
};

const dropRemovedPanels = (presets: LayoutPreset[]): LayoutPreset[] =>
  presets.map((preset) => ({ ...preset, grid: preset.grid.filter(({ kind }) => !REMOVED_PANEL_KINDS.has(kind)) }));

export const migrateSavedPresets = (presets: LayoutPreset[], savedVersion: number): LayoutPreset[] => {
  const onCurrentGrid = migrateGridGranularity(dropRemovedLayouts(presets), savedVersion);
  return removeConditionsPanel(migrateTicketHeight(dropRemovedPanels(onCurrentGrid), savedVersion));
};
