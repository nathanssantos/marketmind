const flashes = new Map<string, number>();
type Listener = (state: { flashes: Map<string, number> }) => void;
const listeners = new Set<Listener>();

const notify = (): void => {
  for (const listener of listeners) {
    listener({ flashes });
  }
};

const flashOrder = (id: string): void => {
  flashes.set(id, performance.now());
  notify();
};

const clearFlash = (id: string): void => {
  if (flashes.delete(id)) notify();
};

const getFlashTime = (id: string): number | undefined => flashes.get(id);

interface OrderFlashStoreApi {
  getState: () => {
    flashes: Map<string, number>;
    flashOrder: (id: string) => void;
    clearFlash: (id: string) => void;
    getFlashTime: (id: string) => number | undefined;
  };
  subscribe: (listener: Listener) => () => void;
}

export const useOrderFlashStore: OrderFlashStoreApi = {
  getState: () => ({ flashes, flashOrder, clearFlash, getFlashTime }),
  subscribe: (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
