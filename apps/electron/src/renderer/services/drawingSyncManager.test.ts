import type { Drawing } from '@marketmind/chart-studies';
import { useDrawingStore } from '@renderer/store/drawingStore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawingSyncManager } from './drawingSyncManager';

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('@renderer/services/trpc', () => ({
  trpc: { drawing: { create: { mutate: api.create }, update: { mutate: api.update }, delete: { mutate: api.remove } } },
}));

const KEY = 'B:1h';
const SAVE_DELAY = 300;
const store = () => useDrawingStore.getState();
const line = { id: 'a', type: 'line', symbol: 'B', interval: '1h', createdAt: 1, updatedAt: 1, visible: true, locked: false, zIndex: 0, startIndex: 1, startPrice: 1, endIndex: 2, endPrice: 2 } as Drawing;

const openSaved = (): void => {
  store().setDrawingsForSymbol('B', '1h', [line]);
  store().setBackendId('a', 'B', '1h', 7);
  drawingSyncManager.registerSymbol(KEY);
};

const createSlowly = (): { finish: () => Promise<void> } => {
  let resolve: (value: { id: number }) => void = () => undefined;
  api.create.mockReturnValue(new Promise((done) => { resolve = done; }));
  drawingSyncManager.registerSymbol(KEY);
  store().addDrawing(line);
  return { finish: async () => { resolve({ id: 9 }); await vi.advanceTimersByTimeAsync(0); } };
};

describe('drawingSyncManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store().clearHistory();
    store().clearAll();
    for (const mutate of Object.values(api)) mutate.mockReset().mockResolvedValue({ id: 9 });
  });

  afterEach(() => {
    drawingSyncManager.unregisterSymbol(KEY);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('saves a burst of changes once, with the last one', async () => {
    openSaved();
    store().updateDrawing('a', { color: '#111111' });
    store().updateDrawing('a', { color: '#222222' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update.mock.calls[0]![0]).toMatchObject({ id: 7, data: expect.stringContaining('#222222') });
  });

  it('saves a change made right before leaving the chart', async () => {
    openSaved();
    store().updateDrawing('a', { color: '#ff0000' });
    drawingSyncManager.unregisterSymbol(KEY);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('deletes a drawing removed while it was being created', async () => {
    const creation = createSlowly();
    store().deleteDrawing('a', 'B', '1h');
    expect(api.remove).not.toHaveBeenCalled();
    await creation.finish();
    expect(api.remove).toHaveBeenCalledWith({ id: 9 });
  });

  it('saves a change made while the drawing was being created', async () => {
    const creation = createSlowly();
    store().updateDrawing('a', { color: '#ff0000' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(api.update).not.toHaveBeenCalled();
    await creation.finish();
    expect(api.update.mock.calls[0]![0]).toMatchObject({ id: 9, data: expect.stringContaining('#ff0000') });
  });

  it('does not save a drawing that was deleted before the delay', async () => {
    openSaved();
    store().updateDrawing('a', { color: '#ff0000' });
    store().deleteDrawing('a', 'B', '1h');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.remove).toHaveBeenCalledWith({ id: 7 });
  });

  it('reports a refused save instead of leaving it unhandled', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    api.update.mockRejectedValue(new Error('offline'));
    openSaved();
    store().updateDrawing('a', { color: '#ff0000' });
    await vi.advanceTimersByTimeAsync(SAVE_DELAY);
    expect(warn).toHaveBeenCalledWith('drawingSync update failed', expect.any(Error));
  });
});
