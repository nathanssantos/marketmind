import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChartCloseDialog } from './ChartCloseDialog';
import type { BackendExecution } from '../orderLineTypes';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) => {
      if (!vars) return key;
      return key.endsWith('.allEntries') ? `${key} ${Object.values(vars).join(' ')}` : key;
    },
  }),
}));

const wrap = (ui: React.ReactElement) => (
  <ChakraProvider value={defaultSystem}>{ui}</ChakraProvider>
);

const mockExec: BackendExecution = {
  id: 'exec-1',
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryPrice: '100',
  quantity: '0.01',
  stopLoss: null,
  takeProfit: null,
  status: 'open',
  setupType: null,
  marketType: 'FUTURES',
  openedAt: new Date().toISOString(),
};

const mockManager = {
  getKlines: () => [{ openTime: 0, closeTime: 0, open: 100, high: 110, low: 95, close: 110, volume: 0 }],
} as unknown as CanvasManager;

describe('ChartCloseDialog', () => {
  it('renders nothing when orderToClose is null', () => {
    const { container } = render(
      wrap(
        <ChartCloseDialog
          orderToClose={null}
          onOpenChange={vi.fn()}
          onConfirmClose={vi.fn()}
          allExecutions={[]}
          manager={null}
          symbol="BTCUSDT"
        />,
      ),
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('renders close-position confirmation with PnL when execution is open', () => {
    render(
      wrap(
        <ChartCloseDialog
          orderToClose="exec-1"
          onOpenChange={vi.fn()}
          onConfirmClose={vi.fn()}
          allExecutions={[mockExec]}
          manager={mockManager}
          symbol="BTCUSDT"
        />,
      ),
    );
    expect(screen.getByText('trading.dialogs.chartClose.title')).toBeInTheDocument();
    expect(screen.getByText('trading.dialogs.chartClose.submit')).toBeInTheDocument();
    expect(screen.getByText(/\+10\.00%/)).toBeInTheDocument();
  });

  const ALL_ENTRIES = 'trading.dialogs.chartClose.message.allEntries';
  const dialogFor = (entries: BackendExecution[], walletType: string) => wrap(
    <ChartCloseDialog
      orderToClose="exec-1"
      onOpenChange={vi.fn()}
      onConfirmClose={vi.fn()}
      allExecutions={entries}
      manager={mockManager}
      symbol="BTCUSDT"
      wallet={{ walletType, exchange: 'BINANCE' }}
    />,
  );

  it('says how many entries will close on a live wallet, and follows the count while it is open', () => {
    const second = { ...mockExec, id: 'exec-2' };
    const third = { ...mockExec, id: 'exec-3' };
    const { rerender } = render(dialogFor([mockExec, second], 'live'));
    expect(screen.getByText(`${ALL_ENTRIES} 2 BTCUSDT`)).toBeInTheDocument();

    rerender(dialogFor([mockExec, second, third], 'live'));
    expect(screen.getByText(`${ALL_ENTRIES} 3 BTCUSDT`)).toBeInTheDocument();

    rerender(dialogFor([mockExec], 'live'));
    expect(screen.queryByText(new RegExp(ALL_ENTRIES))).not.toBeInTheDocument();
  });

  it('does not mention other entries on a paper wallet', () => {
    render(dialogFor([mockExec, { ...mockExec, id: 'exec-2' }], 'paper'));
    expect(screen.getByText('trading.dialogs.chartClose.title')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(ALL_ENTRIES))).not.toBeInTheDocument();
  });

  it('renders sltp removal confirmation with type interpolation', () => {
    render(
      wrap(
        <ChartCloseDialog
          orderToClose="sltp:stopLoss:exec-1"
          onOpenChange={vi.fn()}
          onConfirmClose={vi.fn()}
          allExecutions={[mockExec]}
          manager={mockManager}
          symbol="BTCUSDT"
        />,
      ),
    );
    expect(screen.getByText('trading.dialogs.chartRemoveSlTp.title')).toBeInTheDocument();
    expect(screen.getByText('trading.dialogs.chartRemoveSlTp.submit')).toBeInTheDocument();
  });

  it('renders the trailing stop confirmation with its three facts and the turn-off action', () => {
    render(
      wrap(
        <ChartCloseDialog
          orderToClose="ts-disable"
          onOpenChange={vi.fn()}
          onConfirmClose={vi.fn()}
          allExecutions={[mockExec]}
          manager={mockManager}
          symbol="BTCUSDT"
        />,
      ),
    );
    const dialog = screen.getByRole('dialog', { name: 'trading.dialogs.chartDisableTrailingStop.title' });
    expect(within(dialog).getByText('trading.dialogs.chartDisableTrailingStop.section.scope.description')).toBeInTheDocument();
    expect(within(dialog).getByText('trading.dialogs.chartDisableTrailingStop.section.exchange.description')).toBeInTheDocument();
    expect(within(dialog).getByText('trading.dialogs.chartDisableTrailingStop.section.reenable.description')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'trading.dialogs.chartDisableTrailingStop.submit' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'common.cancel' })).toBeInTheDocument();
  });
});
