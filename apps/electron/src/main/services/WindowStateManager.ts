import type { BrowserWindow } from 'electron';
import { screen } from 'electron';
import Store from 'electron-store';

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
  isFullScreen: boolean;
}

const DEFAULT_STATE: WindowState = {
  width: 1280,
  height: 800,
  isMaximized: false,
  isFullScreen: false,
};

const SAVE_BOUNDS_DEBOUNCE_MS = 500;

const debounce = (callback: () => void, waitMs: number): (() => void) => {
  let timeout: NodeJS.Timeout | null = null;
  return () => {
    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(callback, waitMs);
  };
};

class WindowStateManager {
  private readonly store: Store;
  private state: WindowState | null = null;
  private window: BrowserWindow | null = null;

  constructor() {
    this.store = new Store({
      name: 'window-state',
    });
  }

  private loadState(): WindowState {
    if (this.state) {
      return this.state;
    }

    const savedState = this.store.get('windowState') as WindowState | undefined;

    if (!savedState) {
      this.state = DEFAULT_STATE;
      return this.state;
    }

    const isWithinBounds = this.isStateWithinDisplayBounds(savedState);

    if (!isWithinBounds) {
      this.state = DEFAULT_STATE;
      return this.state;
    }

    this.state = savedState;
    return this.state;
  }

  private isStateWithinDisplayBounds(state: WindowState): boolean {
    const { x: left, y: top } = state;
    if (left === undefined || top === undefined) return true;

    return screen.getAllDisplays().some(({ bounds }) => (
      left >= bounds.x &&
      top >= bounds.y &&
      left + state.width <= bounds.x + bounds.width &&
      top + state.height <= bounds.y + bounds.height
    ));
  }

  public manage(window: BrowserWindow): void {
    this.window = window;

    const state = this.loadState();

    if (state.isMaximized) {
      window.maximize();
    }

    if (state.isFullScreen) {
      window.setFullScreen(true);
    }

    const saveBoundsDebounced = debounce(() => this.saveState(), SAVE_BOUNDS_DEBOUNCE_MS);

    window.on('resize', saveBoundsDebounced);
    window.on('move', saveBoundsDebounced);
    window.on('maximize', () => this.saveState());
    window.on('unmaximize', () => this.saveState());
    window.on('enter-full-screen', () => this.saveState());
    window.on('leave-full-screen', () => this.saveState());
    window.on('close', () => this.saveState());
  }

  private saveState(): void {
    if (!this.window) {
      return;
    }

    const isMaximized = this.window.isMaximized();
    const isFullScreen = this.window.isFullScreen();

    if (!isMaximized && !isFullScreen) {
      const bounds = this.window.getBounds();
      this.state = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized,
        isFullScreen,
      };
    } else {
      const currentState = this.state ?? DEFAULT_STATE;
      const newState: WindowState = {
        width: currentState.width,
        height: currentState.height,
        isMaximized,
        isFullScreen,
      };
      if (currentState.x !== undefined) newState.x = currentState.x;
      if (currentState.y !== undefined) newState.y = currentState.y;
      this.state = newState;
    }

    this.store.set('windowState', this.state);
  }

  public getState(): WindowState {
    return this.loadState();
  }
}

export const windowStateManager = new WindowStateManager();
