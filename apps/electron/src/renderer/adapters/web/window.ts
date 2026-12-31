import type { OpenChartResult } from '@shared/types/platformBridge';
import type { WindowAdapter } from '../types';

const CLOSED_WINDOW_POLL_MS = 1000;
const CHART_WINDOW_FEATURES = 'width=1200,height=800,menubar=no,toolbar=no,location=no,status=no';

const openWindows = new Map<number, Window>();
let windowIdCounter = 0;

const openChart = (symbol = 'BTCUSDT', timeframe = '1d'): OpenChartResult => {
  try {
    const windowId = ++windowIdCounter;
    const newWindow = window.open(`/chart/${symbol}/${timeframe}`, `chart_${windowId}`, CHART_WINDOW_FEATURES);

    if (!newWindow) {
      return { success: false, error: 'Popup blocked. Please allow popups for this site.' };
    }

    openWindows.set(windowId, newWindow);

    const checkInterval = setInterval(() => {
      if (newWindow.closed) {
        openWindows.delete(windowId);
        clearInterval(checkInterval);
      }
    }, CLOSED_WINDOW_POLL_MS);

    return { success: true, windowId };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to open chart window';
    return { success: false, error: message };
  }
};

const getOpenChartWindowIds = (): number[] => {
  for (const [windowId, chartWindow] of openWindows) {
    if (chartWindow.closed) openWindows.delete(windowId);
  }
  return [...openWindows.keys()];
};

export const createWebWindowAdapter = (): WindowAdapter => ({
  openChart: (symbol, timeframe) => Promise.resolve(openChart(symbol, timeframe)),
  getChartWindows: () => Promise.resolve(getOpenChartWindowIds()),
});
