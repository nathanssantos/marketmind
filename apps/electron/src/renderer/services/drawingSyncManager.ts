import type { Drawing } from '@marketmind/chart-studies';
import { serializeDrawingData } from '@marketmind/chart-studies';
import { trpc } from '@renderer/services/trpc';
import { useDrawingStore } from '@renderer/store/drawingStore';

const DEBOUNCE_DELAY = 300;

interface SymbolSync {
  refCount: number;
  unsubscribe: () => void;
  prevDrawings: Drawing[];
  updateTimers: Map<string, NodeJS.Timeout>;
  suppressed: boolean;
}

const symbolSyncs = new Map<string, SymbolSync>();
const pendingCreates = new Set<string>();

const drawingsOf = (syncKey: string): Drawing[] => useDrawingStore.getState().drawingsByKey[syncKey] ?? [];

const warnFailure = (action: 'create' | 'update' | 'delete', error: unknown): void => {
  console.warn(`drawingSync ${action} failed`, error);
};

const savedFieldsOf = (drawing: Drawing): { data: string; visible: boolean; locked: boolean; zIndex: number } => ({
  data: serializeDrawingData(drawing),
  visible: drawing.visible,
  locked: drawing.locked,
  zIndex: drawing.zIndex,
});

const removeFromBackend = async ({ id, symbol, interval }: Drawing): Promise<void> => {
  const store = useDrawingStore.getState();
  const backendId = store.getBackendId(id, symbol, interval);
  if (backendId === undefined) return;
  store.removeBackendId(id, symbol, interval);
  try {
    await trpc.drawing.delete.mutate({ id: backendId });
  } catch (error) {
    warnFailure('delete', error);
  }
};

const saveCurrent = async (syncKey: string, drawingId: string): Promise<void> => {
  const drawing = drawingsOf(syncKey).find(({ id }) => id === drawingId);
  if (!drawing) return;
  const backendId = useDrawingStore.getState().getBackendId(drawingId, drawing.symbol, drawing.interval);
  if (backendId === undefined) return;
  try {
    await trpc.drawing.update.mutate({ id: backendId, ...savedFieldsOf(drawing) });
  } catch (error) {
    warnFailure('update', error);
  }
};

const create = async (syncKey: string, drawing: Drawing): Promise<void> => {
  if (pendingCreates.has(drawing.id)) return;
  pendingCreates.add(drawing.id);
  const { id, symbol, interval, type } = drawing;

  try {
    const created = await trpc.drawing.create.mutate({ symbol, interval, type, ...savedFieldsOf(drawing) });
    if (created?.id === undefined) return;
    useDrawingStore.getState().setBackendId(id, symbol, interval, created.id);
    const current = drawingsOf(syncKey).find((candidate) => candidate.id === id);
    if (!current) await removeFromBackend(drawing);
    else if (current !== drawing) await saveCurrent(syncKey, id);
  } catch (error) {
    warnFailure('create', error);
  } finally {
    pendingCreates.delete(id);
  }
};

const scheduleSave = (syncKey: string, drawingId: string, { updateTimers }: SymbolSync): void => {
  clearTimeout(updateTimers.get(drawingId));
  updateTimers.set(drawingId, setTimeout(() => {
    updateTimers.delete(drawingId);
    void saveCurrent(syncKey, drawingId);
  }, DEBOUNCE_DELAY));
};

const cancelScheduledSave = (drawingId: string, { updateTimers }: SymbolSync): void => {
  clearTimeout(updateTimers.get(drawingId));
  updateTimers.delete(drawingId);
};

const syncChanges = (syncKey: string, sync: SymbolSync): void => {
  const drawings = drawingsOf(syncKey);
  if (sync.suppressed || drawings === sync.prevDrawings) return;

  const previousById = new Map(sync.prevDrawings.map((drawing) => [drawing.id, drawing]));
  sync.prevDrawings = drawings;

  for (const drawing of drawings) {
    const previous = previousById.get(drawing.id);
    previousById.delete(drawing.id);
    if (!previous) void create(syncKey, drawing);
    else if (previous !== drawing) scheduleSave(syncKey, drawing.id, sync);
  }

  for (const removed of previousById.values()) {
    cancelScheduledSave(removed.id, sync);
    void removeFromBackend(removed);
  }
};

export const drawingSyncManager = {
  registerSymbol(syncKey: string): void {
    const existing = symbolSyncs.get(syncKey);
    if (existing) {
      existing.refCount++;
      return;
    }

    const sync: SymbolSync = {
      refCount: 1,
      unsubscribe: useDrawingStore.subscribe(() => syncChanges(syncKey, sync)),
      prevDrawings: drawingsOf(syncKey),
      updateTimers: new Map(),
      suppressed: false,
    };
    symbolSyncs.set(syncKey, sync);
  },

  unregisterSymbol(syncKey: string): void {
    const sync = symbolSyncs.get(syncKey);
    if (!sync) return;

    sync.refCount--;
    if (sync.refCount > 0) return;

    sync.unsubscribe();
    symbolSyncs.delete(syncKey);
    for (const [drawingId, timer] of sync.updateTimers) {
      clearTimeout(timer);
      void saveCurrent(syncKey, drawingId);
    }
  },

  setSuppressSync(syncKey: string, suppressed: boolean): void {
    const sync = symbolSyncs.get(syncKey);
    if (!sync) return;
    sync.suppressed = suppressed;
    if (!suppressed) sync.prevDrawings = drawingsOf(syncKey);
  },
};
