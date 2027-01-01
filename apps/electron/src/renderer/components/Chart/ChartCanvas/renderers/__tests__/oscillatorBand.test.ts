import type { IndicatorDefinition, IndicatorParamValue } from '@marketmind/trading-core';
import { INDICATOR_CATALOG, THRESHOLD_PARAM_KEYS } from '@marketmind/trading-core';
import { OSCILLATOR_CONFIG } from '@shared/constants';
import { describe, expect, it, vi } from 'vitest';
import { getRenderer } from '../index';

vi.mock('@renderer/utils/canvas/priceTagUtils', () => ({ drawPriceTag: vi.fn() }));

const CHART_WIDTH = 500;
const PANEL_HEIGHT = 100;

const bandLinesOf = (definition: IndicatorDefinition, params: Record<string, IndicatorParamValue> = {}): number[] => {
  let dash: number[] = [];
  let start = { x: 0, y: 0 };
  const lines: number[] = [];
  const ctx = {
    beginPath: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    setLineDash: (next: number[]) => { dash = next; },
    moveTo: (x: number, y: number) => { start = { x, y }; },
    lineTo: (x: number, y: number) => {
      const isBandLine = dash === OSCILLATOR_CONFIG.ZONE_LINE_DASH && start.x === 0 && x === CHART_WIDTH && y === start.y;
      if (isBandLine) lines.push(y);
    },
  };
  const manager = {
    getContext: () => ctx,
    getDimensions: () => ({ chartWidth: CHART_WIDTH }),
    getViewport: () => ({ start: 0, end: 3 }),
    getPanelInfo: () => ({ y: 0, height: PANEL_HEIGHT }),
    getFrameCached: (_key: string, compute: () => unknown) => compute(),
    indexToX: (index: number) => index,
    isFlipped: () => false,
  };
  const values = Object.fromEntries(definition.outputs.map(({ key }) => [key, [10, 20, 30]]));
  const input = { instance: { id: 'i', catalogType: definition.type, params }, definition, values };
  getRenderer(definition.render.kind)?.({ manager } as never, input as never);
  return lines;
};

const WITH_BAND = Object.values(INDICATOR_CATALOG).filter(({ valueRange, defaultThresholds }) =>
  valueRange && defaultThresholds?.['oversold'] !== undefined && defaultThresholds['overbought'] !== undefined);

describe('band of the pane indicators', () => {
  it.each(WITH_BAND.map((definition) => [definition.type, definition] as const))('draws both borders and the centre of %s with the same dash', (_type, definition) => {
    const [top, centre, bottom, ...others] = bandLinesOf(definition);

    expect(others).toEqual([]);
    expect(top).toBeLessThan(centre!);
    expect(centre).toBeCloseTo((top! + bottom!) / 2);
  });

  it('keeps the centre between the limits the user set', () => {
    const rsi = INDICATOR_CATALOG['rsi']!;
    const [, centreOfDefault] = bandLinesOf(rsi);
    const [top, centre, bottom] = bandLinesOf(rsi, { [THRESHOLD_PARAM_KEYS.oversold]: 20, [THRESHOLD_PARAM_KEYS.overbought]: 60 });

    expect(centre).toBeCloseTo((top! + bottom!) / 2);
    expect(centre).toBeGreaterThan(centreOfDefault!);
  });
});
