import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface LogEntry {
  id: string;
  timestamp: number;
  level: string;
  emoji: string;
  message: string;
  symbol?: string;
}

const { clearLogs, state } = vi.hoisted(() => ({
  clearLogs: vi.fn(),
  state: { walletId: 'w1' as string | undefined, logs: [] as LogEntry[], prefs: {} as Record<string, unknown> },
}));

vi.mock('@renderer/hooks/useActiveWallet', () => ({
  useActiveWallet: () => ({ activeWallet: state.walletId ? { id: state.walletId } : null }),
}));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => ({ watcherStatus: { activeWatchers: [{}] } }) }));
vi.mock('@renderer/hooks/useAutoTradingLogs', () => ({ useAutoTradingLogs: () => ({ logs: state.logs, clearLogs }) }));
vi.mock('@renderer/store/preferencesStore', () => ({
  useUIPref: (key: string, fallback: unknown) => {
    const [value, setValue] = useState(state.prefs[key] ?? fallback);
    return [value, setValue];
  },
}));

import { LogsTab } from './LogsTab';

const ENTRY: LogEntry = { id: '1', timestamp: 0, level: 'info', emoji: '*', message: 'watching', symbol: 'BTCUSDT' };

const tab = () => (
  <ChakraProvider value={defaultSystem}>
    <LogsTab key="tab" />
  </ChakraProvider>
);

const logBox = (): HTMLElement => {
  let box: HTMLElement | null = screen.getByText('watching');
  while (box && !box.className.includes('ov-y_auto') && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement;
  return box as HTMLElement;
};

const setScroll = (box: HTMLElement, { scrollTop, scrollHeight }: { scrollTop: number; scrollHeight: number }): void => {
  Object.defineProperty(box, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
  box.scrollTop = scrollTop;
};

describe('LogsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(state, { walletId: 'w1', logs: [ENTRY], prefs: {} });
  });

  it('asks for a wallet', () => {
    state.walletId = undefined;
    render(tab());
    expect(screen.getByText('trading.portfolio.noWallet')).toBeInTheDocument();
  });

  it('waits for the first line', () => {
    state.logs = [];
    render(tab());
    expect(screen.getByText('marketSidebar.logs.waiting')).toBeInTheDocument();
  });

  it('shows each line with its symbol, and clears them', () => {
    render(tab());
    expect(screen.getByText('[BTCUSDT]')).toBeInTheDocument();
    expect(screen.getByText('(1)')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('autoTrading.console.clear'));
    expect(clearLogs).toHaveBeenCalledTimes(1);
  });

  it('changes the size of the text up to its limits', () => {
    state.prefs = { logsTabFontSizeIndex: 7 };
    render(tab());
    const larger = screen.getByLabelText('autoTrading.console.increaseFont') as HTMLButtonElement;
    const smaller = screen.getByLabelText('autoTrading.console.decreaseFont') as HTMLButtonElement;
    const lineSize = (): string => getComputedStyle(screen.getByText('watching').parentElement as HTMLElement).fontSize;
    expect(lineSize()).toBe('13px');
    fireEvent.click(larger);
    expect(lineSize()).toBe('14px');
    expect(larger.disabled).toBe(true);
    fireEvent.click(smaller);
    expect(lineSize()).toBe('13px');
  });

  it('follows the last line until the reader scrolls up', () => {
    const { rerender } = render(tab());
    const box = logBox();

    setScroll(box, { scrollTop: 0, scrollHeight: 1000 });
    state.logs = [ENTRY, { ...ENTRY, id: '2', message: 'second' }];
    rerender(tab());
    fireEvent.click(screen.getByLabelText('autoTrading.console.increaseFont'));
    expect(box.scrollTop).toBe(1000);

    setScroll(box, { scrollTop: 100, scrollHeight: 1000 });
    fireEvent.scroll(box);
    state.logs = [...state.logs, { ...ENTRY, id: '3', message: 'third' }];
    fireEvent.click(screen.getByLabelText('autoTrading.console.decreaseFont'));
    expect(screen.getByText('third')).toBeInTheDocument();
    expect(box.scrollTop).toBe(100);
  });
});
