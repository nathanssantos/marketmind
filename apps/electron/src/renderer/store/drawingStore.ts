import type { Drawing, DrawingType } from '@marketmind/chart-studies';
import { create } from 'zustand';
import { duplicateDrawing, type DuplicateOptions } from '@marketmind/chart-studies';

export const compositeKey = (symbol: string, interval: string): string => `${symbol}:${interval}`;

const hydratedKeys = new Set<string>();
const backendIdMaps = new Map<string, Map<string, number>>();

type DrawingOp =
  | { kind: 'add'; key: string; drawing: Drawing }
  | { kind: 'update'; key: string; before: Drawing; after: Drawing }
  | { kind: 'delete'; key: string; drawing: Drawing };

const HISTORY_LIMIT = 100;
const undoStacks = new Map<string, DrawingOp[]>();
const redoStacks = new Map<string, DrawingOp[]>();
let isApplyingHistory = false;
let gestureInProgress: { id: string; op: Extract<DrawingOp, { kind: 'update' }> } | null = null;

const recordOp = (op: DrawingOp): void => {
  if (isApplyingHistory) return;
  gestureInProgress = null;
  const stack = undoStacks.get(op.key) ?? [];
  stack.push(op);
  if (stack.length > HISTORY_LIMIT) stack.shift();
  undoStacks.set(op.key, stack);
  redoStacks.delete(op.key);
};

const recordGestureUpdate = (gesture: string, key: string, before: Drawing, after: Drawing): void => {
  if (gestureInProgress?.id === gesture) {
    gestureInProgress.op.after = after;
    return;
  }
  const op = { kind: 'update' as const, key, before, after };
  recordOp(op);
  gestureInProgress = { id: gesture, op };
};

const forgetGesture = (gesture: string): void => {
  if (gestureInProgress?.id !== gesture) return;
  const { op } = gestureInProgress;
  undoStacks.set(op.key, (undoStacks.get(op.key) ?? []).filter((recorded) => recorded !== op));
  gestureInProgress = null;
};

const applyHistory = (change: () => void): void => {
  gestureInProgress = null;
  isApplyingHistory = true;
  try {
    change();
  } finally {
    isApplyingHistory = false;
  }
};

const pushOperation = (stacks: Map<string, DrawingOp[]>, key: string, op: DrawingOp): void => {
  stacks.set(key, [...(stacks.get(key) ?? []), op]);
};

let clipboardDrawing: Drawing | null = null;

export const setDrawingClipboard = (drawing: Drawing | null): void => {
  clipboardDrawing = drawing ? structuredClone(drawing) : null;
};

export const getDrawingClipboard = (): Drawing | null =>
  clipboardDrawing ? structuredClone(clipboardDrawing) : null;

interface UpdateOptions {
  gesture?: string;
}

interface DrawingState {
  drawingsByKey: Record<string, Drawing[]>;
  activeTool: DrawingType | null;
  selectedDrawingId: string | null;
  magnetEnabled: boolean;

  setActiveTool: (tool: DrawingType | null) => void;
  selectDrawing: (id: string | null) => void;
  setMagnetEnabled: (enabled: boolean) => void;

  addDrawing: (drawing: Drawing) => void;
  updateDrawing: (id: string, updates: Partial<Drawing>, options?: UpdateOptions) => void;
  replaceDrawing: (drawing: Drawing) => void;
  cancelGesture: (gesture: string, original: Drawing) => void;
  deleteDrawing: (id: string, symbol: string, interval: string) => void;
  duplicateDrawing: (source: Drawing, options?: DuplicateOptions) => Drawing;
  getDrawingsForSymbol: (symbol: string, interval: string) => Drawing[];

  setDrawingsForSymbol: (symbol: string, interval: string, drawings: Drawing[]) => void;
  clearAll: () => void;

  markHydrated: (symbol: string, interval: string) => void;
  isHydrated: (symbol: string, interval: string) => boolean;
  setBackendIdMap: (symbol: string, interval: string, map: Map<string, number>) => void;
  getBackendId: (frontendId: string, symbol: string, interval: string) => number | undefined;
  setBackendId: (frontendId: string, symbol: string, interval: string, backendId: number) => void;
  removeBackendId: (frontendId: string, symbol: string, interval: string) => void;

  undo: (symbol: string, interval: string) => boolean;
  redo: (symbol: string, interval: string) => boolean;
  canUndo: (symbol: string, interval: string) => boolean;
  canRedo: (symbol: string, interval: string) => boolean;
  clearHistory: (symbol?: string, interval?: string) => void;
}

export const useDrawingStore = create<DrawingState>((set, get) => ({
  drawingsByKey: {},
  activeTool: null,
  selectedDrawingId: null,
  magnetEnabled: true,

  setActiveTool: (tool) => set((state) => ({
    activeTool: state.activeTool === tool ? null : tool,
    selectedDrawingId: null,
  })),

  selectDrawing: (id) => set({ selectedDrawingId: id, activeTool: null }),

  setMagnetEnabled: (enabled) => set({ magnetEnabled: enabled }),

  addDrawing: (drawing) => {
    const key = compositeKey(drawing.symbol, drawing.interval);
    recordOp({ kind: 'add', key, drawing });
    set((state) => {
      const existing = state.drawingsByKey[key] ?? [];
      return {
        drawingsByKey: {
          ...state.drawingsByKey,
          [key]: [...existing, drawing],
        },
      };
    });
  },

  updateDrawing: (id, updates, { gesture } = {}) => {
    for (const [key, drawings] of Object.entries(get().drawingsByKey)) {
      const before = drawings.find((drawing) => drawing.id === id);
      if (!before) continue;
      const after = { ...before, ...updates, updatedAt: Date.now() } as Drawing;
      if (gesture === undefined) recordOp({ kind: 'update', key, before, after });
      else recordGestureUpdate(gesture, key, before, after);
      get().replaceDrawing(after);
      return;
    }
  },

  replaceDrawing: (drawing) => set((state) => {
    const key = compositeKey(drawing.symbol, drawing.interval);
    const drawings = state.drawingsByKey[key];
    if (!drawings) return state;
    return {
      drawingsByKey: {
        ...state.drawingsByKey,
        [key]: drawings.map((existing) => (existing.id === drawing.id ? drawing : existing)),
      },
    };
  }),

  cancelGesture: (gesture, original) => {
    forgetGesture(gesture);
    get().replaceDrawing({ ...original, updatedAt: Date.now() });
  },

  deleteDrawing: (id, symbol, interval) => {
    const key = compositeKey(symbol, interval);
    const state = get();
    const drawings = state.drawingsByKey[key];
    if (!drawings) return;
    const target = drawings.find(d => d.id === id);
    if (!target) return;
    recordOp({ kind: 'delete', key, drawing: target });
    set({
      drawingsByKey: {
        ...state.drawingsByKey,
        [key]: drawings.filter(d => d.id !== id),
      },
      selectedDrawingId: state.selectedDrawingId === id ? null : state.selectedDrawingId,
    });
  },

  duplicateDrawing: (source, options) => {
    const clone = duplicateDrawing(source, options);
    get().addDrawing(clone);
    set({ selectedDrawingId: clone.id });
    return clone;
  },

  getDrawingsForSymbol: (symbol, interval) => get().drawingsByKey[compositeKey(symbol, interval)] ?? [],

  setDrawingsForSymbol: (symbol, interval, drawings) => set((state) => ({
    drawingsByKey: {
      ...state.drawingsByKey,
      [compositeKey(symbol, interval)]: drawings,
    },
  })),

  clearAll: () => {
    hydratedKeys.clear();
    backendIdMaps.clear();
    set({ drawingsByKey: {}, selectedDrawingId: null, activeTool: null });
  },

  markHydrated: (symbol, interval) => { hydratedKeys.add(compositeKey(symbol, interval)); },
  isHydrated: (symbol, interval) => hydratedKeys.has(compositeKey(symbol, interval)),

  setBackendIdMap: (symbol, interval, map) => { backendIdMaps.set(compositeKey(symbol, interval), map); },

  getBackendId: (frontendId, symbol, interval) => {
    const map = backendIdMaps.get(compositeKey(symbol, interval));
    return map?.get(frontendId);
  },

  setBackendId: (frontendId, symbol, interval, backendId) => {
    const key = compositeKey(symbol, interval);
    let map = backendIdMaps.get(key);
    if (!map) {
      map = new Map();
      backendIdMaps.set(key, map);
    }
    map.set(frontendId, backendId);
  },

  removeBackendId: (frontendId, symbol, interval) => {
    backendIdMaps.get(compositeKey(symbol, interval))?.delete(frontendId);
  },

  undo: (symbol, interval) => {
    const key = compositeKey(symbol, interval);
    const op = undoStacks.get(key)?.pop();
    if (!op) return false;

    const { addDrawing, deleteDrawing, replaceDrawing } = get();
    applyHistory(() => {
      if (op.kind === 'add') deleteDrawing(op.drawing.id, op.drawing.symbol, op.drawing.interval);
      else if (op.kind === 'delete') addDrawing(op.drawing);
      else replaceDrawing({ ...op.before, updatedAt: Date.now() });
    });

    pushOperation(redoStacks, key, op);
    return true;
  },

  redo: (symbol, interval) => {
    const key = compositeKey(symbol, interval);
    const op = redoStacks.get(key)?.pop();
    if (!op) return false;

    const { addDrawing, deleteDrawing, replaceDrawing } = get();
    applyHistory(() => {
      if (op.kind === 'add') addDrawing(op.drawing);
      else if (op.kind === 'delete') deleteDrawing(op.drawing.id, op.drawing.symbol, op.drawing.interval);
      else replaceDrawing({ ...op.after, updatedAt: Date.now() });
    });

    pushOperation(undoStacks, key, op);
    return true;
  },

  canUndo: (symbol, interval) => (undoStacks.get(compositeKey(symbol, interval))?.length ?? 0) > 0,
  canRedo: (symbol, interval) => (redoStacks.get(compositeKey(symbol, interval))?.length ?? 0) > 0,

  clearHistory: (symbol, interval) => {
    gestureInProgress = null;
    if (symbol === undefined || interval === undefined) {
      undoStacks.clear();
      redoStacks.clear();
      return;
    }
    const key = compositeKey(symbol, interval);
    undoStacks.delete(key);
    redoStacks.delete(key);
  },
}));
