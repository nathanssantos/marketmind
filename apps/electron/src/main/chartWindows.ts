import type { BrowserWindow as BrowserWindowType } from 'electron';
import * as electron from 'electron';
import { debugLog } from './debugLog';
import { rendererUrl, rendererWebPreferences, toggleDevToolsOnShortcut } from './rendererTarget';

const { BrowserWindow } = electron;

const CHART_WINDOW_SIZE = { width: 1000, height: 700, minWidth: 320, minHeight: 400 } as const;

const chartWindows = new Map<number, BrowserWindowType>();
let chartWindowCounter = 0;

const chartRoute = (symbol?: string, timeframe?: string): string => {
  if (!symbol) return '#/chart';
  const symbolRoute = `#/chart/${encodeURIComponent(symbol)}`;
  return timeframe ? `${symbolRoute}/${encodeURIComponent(timeframe)}` : symbolRoute;
};

export const createChartWindow = (symbol?: string, timeframe?: string): number => {
  debugLog('Creating chart window for symbol:', symbol ?? 'default', 'timeframe:', timeframe ?? 'default');

  const windowId = ++chartWindowCounter;
  const chartWindow = new BrowserWindow({
    ...CHART_WINDOW_SIZE,
    show: false,
    title: `MarketMind - ${symbol ?? 'Chart'}`,
    webPreferences: rendererWebPreferences(),
  });
  chartWindows.set(windowId, chartWindow);

  chartWindow.once('ready-to-show', () => {
    debugLog('Chart window ready to show');
    chartWindow.show();
  });

  void chartWindow.loadURL(rendererUrl(chartRoute(symbol, timeframe)));
  toggleDevToolsOnShortcut(chartWindow.webContents);

  chartWindow.on('closed', () => {
    chartWindows.delete(windowId);
    debugLog(`Chart window ${windowId} closed`);
  });

  return windowId;
};

export const getChartWindowIds = (): number[] => Array.from(chartWindows.keys());
