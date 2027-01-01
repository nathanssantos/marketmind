import { describe, expect, it } from 'vitest';
import type { ChartCanvasProps } from '../ChartCanvas';
import { arePropsStructurallyEqual } from './arePropsStructurallyEqual';

const props: ChartCanvasProps = { klines: [], symbol: 'BTCUSDT', timeframe: '1h', panelId: 'panel-1' };

describe('arePropsStructurallyEqual', () => {
  it('keeps the chart when nothing changed', () => {
    expect(arePropsStructurallyEqual(props, { ...props })).toBe(true);
  });

  it('draws the chart again when it moves to another panel', () => {
    expect(arePropsStructurallyEqual(props, { ...props, panelId: 'panel-2' })).toBe(false);
  });
});
