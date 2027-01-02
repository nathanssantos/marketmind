import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));

vi.mock('./preferencesStore', () => ({
  usePreferencesStore: {
    getState: () => ({ chart: {} }),
  },
}));

import { trpc } from '@renderer/services/trpc';
import { LAYOUT_TEMPLATES } from '@renderer/grid/layoutTemplates';
import { migrateGridGranularity, migrateSavedPresets, migrateTicketHeight, migrateToWholeTicket, removeConditionsPanel, scalePosition } from './layoutMigrations';
import { hydrateLayoutStore } from './layoutPersistence';
import { useLayoutStore } from './layoutStore';
import { DEFAULT_LAYOUT_SEED } from './seed/defaultLayoutSeed';
import { PANEL_REGISTRY } from '@renderer/grid/panel-registry';
import type { ChartPanelConfig, GridPanelConfig, LayoutPreset, NamedPanelConfig } from '@shared/types/layout';
import { GRID_VERSION, TRADING_RAIL_ROWS } from '@shared/types/layout';

const baseSnapshot = useLayoutStore.getState();

const resetState = () => {
  useLayoutStore.setState(baseSnapshot, true);
};

describe('layoutStore — addLayout', () => {
  beforeEach(resetState);
  afterEach(resetState);

  it('creates an empty layout (single chart) when no template is given', () => {
    const { result } = renderHook(() => useLayoutStore());
    const before = result.current.layoutPresets.length;
    act(() => {
      result.current.addLayout('My layout');
    });
    const after = result.current.layoutPresets;
    expect(after).toHaveLength(before + 1);
    const created = after[after.length - 1]!;
    expect(created.name).toBe('My layout');
    expect(created.grid).toHaveLength(1);
    expect(created.grid[0]?.kind).toBe('chart');
  });

  it('creates a layout from a trading variant template (3 charts + ticket / orders / portfolio / positions)', () => {
    const { result } = renderHook(() => useLayoutStore());
    act(() => {
      result.current.addLayout('Trading 2', 'tradingSwing');
    });
    const created = result.current.layoutPresets.at(-1)!;
    expect(created.name).toBe('Trading 2');
    const kinds = created.grid.map((p) => p.kind).sort();
    expect(kinds).toEqual(['chart', 'chart', 'chart', 'orders', 'portfolio', 'positions', 'ticket']);
    const charts = created.grid.filter((p) => p.kind === 'chart') as ChartPanelConfig[];
    expect(charts.map((c) => c.timeframe).sort()).toEqual(['15m', '1h', '4h']);
  });

  it('each trading variant template renders its declared timeframes', () => {
    const cases: Array<['tradingScalp' | 'tradingDay' | 'tradingMidterm' | 'tradingPosition' | 'tradingLong', string[]]> = [
      ['tradingScalp', ['15m', '1m', '5m']],
      ['tradingDay', ['15m', '1h', '5m']],
      ['tradingMidterm', ['1d', '1h', '4h']],
      ['tradingPosition', ['1d', '1w', '4h']],
      ['tradingLong', ['1M', '1d', '1w']],
    ];
    for (const [key, expected] of cases) {
      const { result } = renderHook(() => useLayoutStore());
      act(() => {
        result.current.addLayout(`x-${key}`, key);
      });
      const created = result.current.layoutPresets.at(-1)!;
      const charts = (created.grid.filter((p) => p.kind === 'chart') as ChartPanelConfig[])
        .map((c) => c.timeframe)
        .sort();
      expect(charts).toEqual(expected);
    }
  });

  it('creates a layout from the auto-trading template', () => {
    const { result } = renderHook(() => useLayoutStore());
    act(() => {
      result.current.addLayout('AT', 'autoTrading');
    });
    const created = result.current.layoutPresets.at(-1)!;
    const kinds = created.grid.map((p) => p.kind).sort();
    expect(kinds).toEqual(['chart', 'chart', 'chart', 'orders', 'portfolio', 'positions', 'watchers']);
  });

  it('LAYOUT_TEMPLATES exports the full set (empty + 6 trading variants + auto-trading + market-indicators)', () => {
    const keys = LAYOUT_TEMPLATES.map((t) => t.key).sort();
    expect(keys).toEqual([
      'autoTrading',
      'empty',
      'marketIndicators',
      'tradingDay',
      'tradingLong',
      'tradingMidterm',
      'tradingPosition',
      'tradingScalp',
      'tradingSwing',
    ]);
  });
});

describe('layoutStore — duplicateLayout', () => {
  beforeEach(resetState);
  afterEach(resetState);

  it('clones a layout with a new id, " (copy)" suffix, and re-minted panel ids', () => {
    const { result } = renderHook(() => useLayoutStore());
    const source = result.current.layoutPresets[0]!;
    const sourceIds = source.grid.map((p) => p.id);

    act(() => {
      result.current.duplicateLayout(source.id);
    });

    const copy = result.current.layoutPresets.at(-1)!;
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe(`${source.name} (copy)`);
    expect(copy.grid).toHaveLength(source.grid.length);
    for (const p of copy.grid) {
      expect(sourceIds).not.toContain(p.id);
    }
  });

  it('uses the provided custom name when given', () => {
    const { result } = renderHook(() => useLayoutStore());
    const source = result.current.layoutPresets[0]!;
    act(() => {
      result.current.duplicateLayout(source.id, 'Backup of Trading');
    });
    expect(result.current.layoutPresets.at(-1)!.name).toBe('Backup of Trading');
  });

  it('is a no-op when the layoutId does not exist', () => {
    const { result } = renderHook(() => useLayoutStore());
    const before = result.current.layoutPresets.length;
    act(() => {
      result.current.duplicateLayout('does-not-exist');
    });
    expect(result.current.layoutPresets).toHaveLength(before);
  });
});

describe('layoutStore — migrateGridGranularity', () => {
  it('returns presets unchanged when fromVersion >= GRID_VERSION', () => {
    const presets: LayoutPreset[] = [{
      id: 'l1',
      name: 'L1',
      order: 0,
      grid: [{
        id: 'p1',
        kind: 'chart',
        timeframe: '1h',
        chartType: 'kline',
        gridPosition: { x: 0, y: 0, w: 6, h: 10 },
        windowState: 'normal',
      } satisfies ChartPanelConfig],
    }];
    const out = migrateGridGranularity(presets, GRID_VERSION);
    expect(out).toBe(presets);
  });

  it('scales v1 panels by ×16 horizontal and ×4 vertical', () => {
    const presets: LayoutPreset[] = [{
      id: 'l1',
      name: 'L1',
      order: 0,
      grid: [{
        id: 'p1',
        kind: 'chart',
        timeframe: '1h',
        chartType: 'kline',
        gridPosition: { x: 6, y: 10, w: 6, h: 10 },
        windowState: 'normal',
      } satisfies ChartPanelConfig],
    }];

    const out = migrateGridGranularity(presets, 1);
    const pos = out[0]!.grid[0]!.gridPosition;
    expect(pos).toEqual({
      x: 6 * 16,   // 96
      y: 10 * 4,   // 40
      w: 6 * 16,   // 96
      h: 10 * 4,   // 40
    });
  });

  it('scales savedGridPosition when present', () => {
    const presets: LayoutPreset[] = [{
      id: 'l1',
      name: 'L1',
      order: 0,
      grid: [{
        id: 'p1',
        kind: 'ticket',
        gridPosition: { x: 0, y: 0, w: 4, h: 12 },
        savedGridPosition: { x: 1, y: 2, w: 3, h: 4 },
        windowState: 'minimized',
      } satisfies NamedPanelConfig],
    }];
    const out = migrateGridGranularity(presets, 1);
    expect(out[0]!.grid[0]!.savedGridPosition).toEqual({ x: 16, y: 8, w: 48, h: 16 });
  });

  it('preserves panel identity, kind, and other fields during migration', () => {
    const presets: LayoutPreset[] = [{
      id: 'l1',
      name: 'L1',
      order: 0,
      grid: [{
        id: 'panel-id-keep',
        kind: 'chart',
        timeframe: '4h',
        chartType: 'line',
        gridPosition: { x: 0, y: 0, w: 6, h: 20 },
        windowState: 'normal',
      } satisfies ChartPanelConfig],
    }];
    const out = migrateGridGranularity(presets, 1);
    const panel = out[0]!.grid[0]! as ChartPanelConfig;
    expect(panel.id).toBe('panel-id-keep');
    expect(panel.kind).toBe('chart');
    expect(panel.timeframe).toBe('4h');
    expect(panel.chartType).toBe('line');
    expect(panel.windowState).toBe('normal');
  });
});

describe('layoutStore — scalePosition', () => {
  it('multiplies each axis by its factor and rounds to integer', () => {
    expect(scalePosition({ x: 1.4, y: 2.5, w: 3.6, h: 4.4 }, 2, 4)).toEqual({
      x: 3,
      y: 10,
      w: 7,
      h: 18,
    });
  });
});

const TICKET_ROWS_OF_GRID_VERSION_3 = 27;

describe('layoutStore — migrateTicketHeight', () => {
  const rail = (ticketH: number, belowH: number): LayoutPreset[] => [{
    id: 'l1',
    name: 'L1',
    order: 0,
    grid: [
      { id: 'portfolio', kind: 'portfolio', gridPosition: { x: 159, y: 0, w: 33, h: 35 }, windowState: 'normal' } satisfies NamedPanelConfig,
      { id: 'ticket', kind: 'ticket', gridPosition: { x: 159, y: 35, w: 33, h: ticketH }, windowState: 'normal' } satisfies NamedPanelConfig,
      { id: 'below', kind: 'orders', gridPosition: { x: 159, y: 35 + ticketH, w: 33, h: belowH }, windowState: 'normal' } satisfies NamedPanelConfig,
    ],
  }];
  const positionOf = (presets: LayoutPreset[], id: string) => presets[0]!.grid.find((p) => p.id === id)!.gridPosition;

  it('grows a short ticket to the default height and takes the rows from the panel below', () => {
    const out = migrateTicketHeight(rail(19, 28), 2);

    expect(positionOf(out, 'ticket')).toEqual({ x: 159, y: 35, w: 33, h: TICKET_ROWS_OF_GRID_VERSION_3 });
    expect(positionOf(out, 'below')).toEqual({ x: 159, y: 35 + TICKET_ROWS_OF_GRID_VERSION_3, w: 33, h: 28 - (TICKET_ROWS_OF_GRID_VERSION_3 - 19) });
    expect(positionOf(out, 'portfolio')).toEqual({ x: 159, y: 0, w: 33, h: 35 });
  });

  it('keeps a minimum height for the panel below and grows the ticket only by what is left', () => {
    const out = migrateTicketHeight(rail(19, 10), 2);

    expect(positionOf(out, 'below').h).toBe(8);
    expect(positionOf(out, 'ticket').h).toBe(19 + 2);
    expect(positionOf(out, 'below').y).toBe(35 + 21);
  });

  it('grows the ticket when nothing sits below it', () => {
    const presets: LayoutPreset[] = [{ ...rail(19, 28)[0]!, grid: rail(19, 28)[0]!.grid.filter((p) => p.id !== 'below') }];

    const out = migrateTicketHeight(presets, 2);

    expect(positionOf(out, 'ticket').h).toBe(TICKET_ROWS_OF_GRID_VERSION_3);
  });

  it('leaves a ticket that is already tall enough and layouts already on the current version', () => {
    const tall = rail(TICKET_ROWS_OF_GRID_VERSION_3 + 2, 20);
    expect(migrateTicketHeight(tall, 2)[0]!.grid).toEqual(tall[0]!.grid);

    const short = rail(19, 28);
    expect(migrateTicketHeight(short, GRID_VERSION)).toBe(short);
  });
});

describe('layoutStore — migrateToWholeTicket', () => {
  const panel = (kind: string, y: number, h: number, column = { x: 159, w: 33 }) =>
    ({ id: kind, kind, gridPosition: { ...column, y, h }, windowState: 'normal' }) as GridPanelConfig;
  const presetOf = (grid: GridPanelConfig[]): LayoutPreset[] => [{ id: 'l1', name: 'L1', order: 0, grid }];
  const rowsOf = (presets: LayoutPreset[]) =>
    Object.fromEntries(presets[0]!.grid.map(({ id, gridPosition: { y, h } }) => [id, [y, h]]));

  it.each([[55, 27], [50, 32]])('gives the ticket the rows it needs from the %i of the panel above', (portfolioRows, ticketRows) => {
    const saved = presetOf([panel('chart', 0, 82, { x: 0, w: 159 }), panel('portfolio', 0, portfolioRows), panel('ticket', portfolioRows, ticketRows)]);

    expect(rowsOf(migrateSavedPresets(saved, 3))).toEqual({ chart: [0, 82], portfolio: [0, TRADING_RAIL_ROWS.portfolio], ticket: [TRADING_RAIL_ROWS.portfolio, TRADING_RAIL_ROWS.ticket] });
  });

  it('keeps a ticket the user made taller', () => {
    expect(rowsOf(migrateToWholeTicket(presetOf([panel('portfolio', 0, 42), panel('ticket', 42, 40)]), 3))).toEqual({ portfolio: [0, 42], ticket: [42, 40] });
  });

  it('keeps a minimum height for the panel above', () => {
    expect(rowsOf(migrateToWholeTicket(presetOf([panel('portfolio', 0, 10), panel('ticket', 10, 27)]), 3))).toEqual({ portfolio: [0, 8], ticket: [8, 29] });
  });

  it('leaves the layout as it was when the panel above is in another column or there is none', () => {
    expect(rowsOf(migrateToWholeTicket(presetOf([panel('chart', 0, 55, { x: 96, w: 96 }), panel('ticket', 55, 27)]), 3))).toEqual({ chart: [0, 55], ticket: [55, 27] });
    expect(rowsOf(migrateToWholeTicket(presetOf([panel('ticket', 0, 27)]), 3))).toEqual({ ticket: [0, 27] });
  });

  it('runs once, so a ticket made shorter afterwards stays short', () => {
    const saved = presetOf([panel('portfolio', 0, 55), panel('ticket', 55, 27)]);
    expect(migrateToWholeTicket(saved, GRID_VERSION)).toBe(saved);
  });
});

describe('layoutStore — the conditions panel, gone from the app', () => {
  const panel = (kind: string, y: number, h: number, column = { x: 159, w: 33 }) =>
    ({ id: kind, kind, gridPosition: { ...column, y, h }, windowState: 'normal' }) as GridPanelConfig;
  const rowsAfterRemoval = (grid: GridPanelConfig[]) =>
    Object.fromEntries(removeConditionsPanel([{ id: 'l1', name: 'L1', order: 0, grid }])[0]!.grid.map(({ id, gridPosition: { y, h } }) => [id, [y, h]]));

  it.each(['confluence', 'checklist'])('gives its rows to the portfolio and to a ticket that is too short (%s)', (kind) => {
    expect(rowsAfterRemoval([panel('portfolio', 0, 35), panel('ticket', 35, 25), panel(kind, 60, 22), panel('orders', 82, 32, { x: 96, w: 96 })]))
      .toEqual({ portfolio: [0, 55], ticket: [55, TICKET_ROWS_OF_GRID_VERSION_3], orders: [82, 32] });
  });

  it('keeps the size of a ticket the user made taller', () => {
    expect(rowsAfterRemoval([panel('portfolio', 0, 35), panel('ticket', 35, 40), panel('confluence', 75, 22)]))
      .toEqual({ portfolio: [0, 57], ticket: [57, 40] });
  });

  it('gives its rows to a portfolio that sits below it', () => {
    expect(rowsAfterRemoval([panel('confluence', 0, 22), panel('ticket', 22, 40), panel('portfolio', 62, 35)]))
      .toEqual({ ticket: [0, 40], portfolio: [40, 57] });
  });

  it('only takes it out when the portfolio is in another column or a wider panel sits between them', () => {
    expect(rowsAfterRemoval([panel('portfolio', 0, 35, { x: 0, w: 96 }), panel('ticket', 35, 25), panel('confluence', 60, 22)]))
      .toEqual({ portfolio: [0, 35], ticket: [35, 25] });
    expect(rowsAfterRemoval([panel('portfolio', 0, 35), panel('orders', 35, 25, { x: 96, w: 96 }), panel('confluence', 60, 22)]))
      .toEqual({ portfolio: [0, 35], orders: [35, 25] });
  });

  it('leaves a layout without it as it was', () => {
    expect(rowsAfterRemoval([panel('portfolio', 0, 50), panel('ticket', 50, 20)])).toEqual({ portfolio: [0, 50], ticket: [50, 20] });
  });

  it('is in no template and in no layout a new account starts with', () => {
    const kinds = [...LAYOUT_TEMPLATES.flatMap(({ buildGrid }) => buildGrid()), ...DEFAULT_LAYOUT_SEED.layoutPresets.flatMap(({ grid }) => grid)].map(({ kind }) => kind);
    expect(kinds.filter((kind) => !(kind in PANEL_REGISTRY))).toEqual([]);
  });
});

describe('layoutStore — a saved layout of a removed feature', () => {
  beforeEach(resetState);
  afterEach(resetState);

  const panel = (kind: string) => ({ id: `panel-${kind}`, kind, gridPosition: { x: 0, y: 0, w: 96, h: 32 }, windowState: 'normal' });
  const TRADING = { id: 'trading', name: 'Trading', grid: [panel('orders')], order: 0 };
  const MINE = { id: 'mine', name: 'Mine', grid: [panel('orders'), panel('autoTradingSetup')], order: 1 };
  const REMOVED = { id: 'removed', name: 'Auto-Scalping', grid: [panel('orders'), panel('autoTradingSetup')], order: 2 };

  const hydrateWith = async (layoutPresets: unknown[], activeLayoutId: string) => {
    vi.mocked(trpc.layout.get.query).mockResolvedValueOnce({ gridVersion: GRID_VERSION, layoutPresets, activeLayoutId } as never);
    await hydrateLayoutStore();
    const state = useLayoutStore.getState();
    return { activeLayoutId: state.activeLayoutId, layouts: state.layoutPresets.map(({ id, grid }) => [id, grid.map(({ kind }) => kind)]) };
  };

  it('leaves the list, and the first layout opens when it was the active one', async () => {
    expect(await hydrateWith([TRADING, REMOVED], 'removed')).toEqual({ activeLayoutId: 'trading', layouts: [['trading', ['orders']]] });
  });

  it('keeps the other layouts of the user, without the removed panel', async () => {
    expect(await hydrateWith([TRADING, MINE], 'mine')).toEqual({ activeLayoutId: 'mine', layouts: [['trading', ['orders']], ['mine', ['orders']]] });
  });

  it('opens without the conditions panel, with its rows in the portfolio', async () => {
    const rail = (kind: string, y: number, h: number) => ({ ...panel(kind), gridPosition: { x: 159, y, w: 33, h } });
    await hydrateWith([{ ...TRADING, grid: [rail('portfolio', 0, 35), rail('ticket', 35, 27), rail('confluence', 62, 20)] }], 'trading');

    expect(useLayoutStore.getState().layoutPresets[0]!.grid.map(({ kind, gridPosition: { y, h } }) => [kind, y, h])).toEqual([['portfolio', 0, 55], ['ticket', 55, 27]]);
  });

  it('stays without the removed panel when it is the only layout', async () => {
    expect(await hydrateWith([REMOVED], 'removed')).toEqual({ activeLayoutId: 'removed', layouts: [['removed', ['orders']]] });
  });
});
