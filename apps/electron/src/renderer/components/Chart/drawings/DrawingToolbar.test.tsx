import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { Drawing } from '@marketmind/chart-studies';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingToolbar } from './DrawingToolbar';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const BORDER = 'chart.drawingToolbar.border';
const FILL = 'chart.drawingToolbar.fill';
const manager = { markDirty: vi.fn() } as unknown as CanvasManager;

const show = (extra: object = {}): void => {
  const drawing = {
    id: 'd', type: 'rectangle', symbol: 'BTCUSDT', interval: '1h', visible: true, locked: false, zIndex: 0,
    createdAt: 1, updatedAt: 1, startIndex: 0, startPrice: 1, endIndex: 5, endPrice: 2, ...extra,
  } as Drawing;
  useDrawingStore.getState().setDrawingsForSymbol('BTCUSDT', '1h', [drawing]);
  useDrawingStore.getState().selectDrawing('d');
  render(
    <ChakraProvider value={defaultSystem}>
      <DrawingToolbar manager={manager} symbol="BTCUSDT" interval="1h" />
    </ChakraProvider>,
  );
};
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
const onlyPart = (): unknown => (useDrawingStore.getState().getDrawingsForSymbol('BTCUSDT', '1h')[0] as { onlyPart?: string }).onlyPart;

describe('DrawingToolbar border and background', () => {
  beforeEach(() => useDrawingStore.getState().clearAll());

  it('removes the border and then refuses to remove the background', () => {
    show();
    fireEvent.click(button(BORDER));
    expect(onlyPart()).toBe('fill');
    expect(button(FILL)).toBeDisabled();
    fireEvent.click(button(FILL));
    expect(onlyPart()).toBe('fill');
  });

  it('removes the background and then refuses to remove the border', () => {
    show();
    fireEvent.click(button(FILL));
    expect(onlyPart()).toBe('border');
    expect(button(BORDER)).toBeDisabled();
  });

  it('brings the removed part back', () => {
    show({ onlyPart: 'fill' });
    fireEvent.click(button(BORDER));
    expect(onlyPart()).toBeUndefined();
    expect(button(FILL)).toBeEnabled();
  });

  it('turns the line widths off while there is no border', () => {
    show({ onlyPart: 'fill' });
    expect(button('chart.drawingToolbar.thick')).toBeDisabled();
  });

  it('does not change a locked drawing', () => {
    show({ locked: true });
    expect(button(BORDER)).toBeDisabled();
    expect(button(FILL)).toBeDisabled();
  });

  it('does not offer the choice for a drawing without background', () => {
    show({ type: 'line' });
    expect(screen.queryByRole('button', { name: BORDER })).toBeNull();
    expect(screen.queryByRole('button', { name: FILL })).toBeNull();
  });
});
