import type { ServerToClientEvents } from '@marketmind/types';
import { IS_E2E_BYPASS_AUTH } from '@shared/constants';
import type { Socket } from 'socket.io-client';
import { useBacktestDialogStore } from '../store/backtestDialogStore';
import { useConnectionStore } from '../store/connectionStore';
import { useDrawingStore } from '../store/drawingStore';
import { useIndicatorStore } from '../store/indicatorStore';
import { useLayoutStore } from '../store/layoutStore';
import { useQuickTradeStore } from '../store/quickTradeStore';
import { usePanActivityStore } from '../store/panActivityStore';
import { usePreferencesStore } from '../store/preferencesStore';
import { usePriceStore } from '../store/priceStore';
import { useScreenerStore } from '../store/screenerStore';
import { useUIStore } from '../store/uiStore';
import type { CanvasManager } from './canvas/CanvasManager';

interface SocketTestBridge {
  emit: (event: string, payload: unknown) => void;
  getListenerCount: (event: string) => number;
  /** Hook-level subscriber count from the bus (not the underlying
   *  socket.io listener, which is always at most 1). Use to validate
   *  that pauseWhenIdle actually releases when panels unmount. */
  getBusListenerCount: (event: string) => number;
  /** Number of distinct subscribed rooms (per (kind, symbol) pair).
   *  0 = nobody is subscribed → server gets no traffic. */
  getActiveRoomCount: () => number;
  listEvents: () => string[];
}

interface GlobalActionsBridge {
  openSettings: (tab?: string) => void;
  openSymbolSelector: () => void;
  navigateToSymbol: (symbol: string, marketType?: 'SPOT' | 'FUTURES') => void;
  closeAll: () => void;
  setTimeframe: (tf: string) => void;
  setChartType: (type: string) => void;
  setMarketType: (marketType: 'SPOT' | 'FUTURES') => void;
}

declare global {
  interface Window {
    __drawingStore?: typeof useDrawingStore;
    __indicatorStore?: typeof useIndicatorStore;
    __layoutStore?: typeof useLayoutStore;
    __preferencesStore?: typeof usePreferencesStore;
    __priceStore?: typeof usePriceStore;
    __connectionStore?: typeof useConnectionStore;
    __uiStore?: typeof useUIStore;
    __backtestDialogStore?: typeof useBacktestDialogStore;
    __screenerStore?: typeof useScreenerStore;
    __panActivityStore?: typeof usePanActivityStore;
    __canvasManager?: CanvasManager | null;
    __isPanning?: boolean;
    __socket?: Socket | null;
    __socketTestBridge?: SocketTestBridge;
    __globalActions?: GlobalActionsBridge;
    __setColorMode?: (mode: 'light' | 'dark') => void;
    __quickTradeStore?: typeof useQuickTradeStore;
  }
}

export const installE2EBridge = (): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__drawingStore = useDrawingStore;
  window.__indicatorStore = useIndicatorStore;
  window.__layoutStore = useLayoutStore;
  window.__quickTradeStore = useQuickTradeStore;
  window.__preferencesStore = usePreferencesStore;
  window.__priceStore = usePriceStore;
  window.__connectionStore = useConnectionStore;
  window.__uiStore = useUIStore;
  window.__backtestDialogStore = useBacktestDialogStore;
  window.__screenerStore = useScreenerStore;
  window.__panActivityStore = usePanActivityStore;
};

export const exposeCanvasManagerForE2E = (manager: CanvasManager | null): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__canvasManager = manager;
};

export const exposeIsPanningForE2E = (isPanning: boolean): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__isPanning = isPanning;
};

export const exposeGlobalActionsForE2E = (actions: GlobalActionsBridge): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__globalActions = actions;
};

export const exposeColorModeForE2E = (setter: (mode: 'light' | 'dark') => void): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__setColorMode = setter;
};

interface SocketSubscriptions {
  getBusListenerCount: (event: keyof ServerToClientEvents) => number;
  getActiveRoomCount: () => number;
}

export const exposeSocketForE2E = (socket: Socket | null, subscriptions: SocketSubscriptions): void => {
  if (!IS_E2E_BYPASS_AUTH) return;
  if (typeof window === 'undefined') return;
  window.__socket = socket;
  if (socket) {
    window.__socketTestBridge = {
      emit: (event: string, payload: unknown): void => {
        const listeners = socket.listeners(event) as ((...args: unknown[]) => void)[];
        for (const listener of listeners) {
          try {
            listener(payload);
          } catch {
            /* swallow errors in test bridge — same as socket.io would */
          }
        }
      },
      getListenerCount: (event: string): number => socket.listeners(event).length,
      getBusListenerCount: (event: string): number =>
        subscriptions.getBusListenerCount(event as keyof ServerToClientEvents),
      getActiveRoomCount: (): number => subscriptions.getActiveRoomCount(),
      listEvents: (): string[] => {
        const anySocket = socket as unknown as { _callbacks?: Record<string, unknown> };
        const callbacks = anySocket._callbacks ?? {};
        return Object.keys(callbacks).map((k) => (k.startsWith('$') ? k.slice(1) : k));
      },
    };
  } else {
    window.__socketTestBridge = undefined;
  }
};
