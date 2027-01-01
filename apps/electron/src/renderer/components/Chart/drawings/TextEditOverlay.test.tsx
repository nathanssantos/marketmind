import type { TextDrawing } from '@marketmind/chart-studies';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { TextEditOverlay } from './TextEditOverlay';

const SYMBOL = 'BTCUSDT';
const INTERVAL = '1h';

const manager = {
  priceToY: () => 100,
  yToPrice: () => 0,
  indexToX: () => 50,
  indexToCenterX: () => 50,
  timeToIndex: () => 0,
  getKlineTime: () => undefined,
} as unknown as CanvasManager;

const textDrawing = (id: string, text: string): TextDrawing => ({
  id, type: 'text', symbol: SYMBOL, interval: INTERVAL, visible: true, locked: false, zIndex: 0, createdAt: 0, updatedAt: 0,
  color: '#fff', lineWidth: 1, index: 0, price: 100, text, fontSize: 14, fontWeight: 'normal', textDecoration: 'none',
});

const store = () => useDrawingStore.getState();
const select = (id: string | null) => act(() => store().selectDrawing(id));
const textOf = (id: string) => store().getDrawingsForSymbol(SYMBOL, INTERVAL).find((drawing) => drawing.id === id);

describe('TextEditOverlay', () => {
  beforeEach(() => {
    store().setDrawingsForSymbol(SYMBOL, INTERVAL, [textDrawing('empty', ''), textDrawing('other', ''), textDrawing('written', 'support')]);
    store().selectDrawing(null);
    render(<TextEditOverlay manager={manager} symbol={SYMBOL} interval={INTERVAL} />);
  });

  it('opens focused on a selected text that has nothing written', () => {
    select('empty');
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('stays closed on a text that is already written', () => {
    select('written');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('stores what was typed and closes on Enter', () => {
    select('empty');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'resistance' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(textOf('empty')).toMatchObject({ text: 'resistance' });
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('deletes the text left empty on Escape', () => {
    select('empty');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(textOf('empty')).toBeUndefined();
  });

  it('closes on Escape with something typed and opens again on the next selection', () => {
    select('empty');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'draft' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('textbox')).toBeNull();

    select(null);
    select('empty');
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('starts blank on another empty text selected while one is open', () => {
    select('empty');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'draft' } });
    select('other');
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('textbox')).toHaveFocus();
  });
});
