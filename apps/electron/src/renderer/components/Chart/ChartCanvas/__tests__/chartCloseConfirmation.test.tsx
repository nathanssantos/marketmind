import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { getClickedOrderId } from '../../orderLineHitTest';
import type { SLTPCloseButton } from '../../orderLineTypes';
import type { BackendExecution } from '../../useOrderLinesRenderer';

const { updateTrailingConfigMutate, cancelProtectionOrder } = vi.hoisted(() => ({
  updateTrailingConfigMutate: vi.fn(),
  cancelProtectionOrder: vi.fn(() => new Promise<void>(() => {})),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${Object.values(vars).join(' ')}` : key,
  }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    trading: { updateSymbolTrailingConfig: { useMutation: () => ({ mutate: updateTrailingConfigMutate }) } },
    futuresTrading: { cancelOrder: { useMutation: () => ({ mutateAsync: vi.fn() }) } },
  },
}));
vi.mock('@renderer/hooks/useBackendTradingMutations', () => ({
  useBackendTradingMutations: () => ({
    createOrder: vi.fn(),
    closeExecution: vi.fn(),
    cancelExecution: vi.fn(),
    updateExecutionSLTP: vi.fn(),
    cancelProtectionOrder,
    updatePendingEntry: vi.fn(),
  }),
}));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '0', isReady: true, notReadyReason: undefined }),
}));
vi.mock('@renderer/hooks/useToast', () => ({
  useToast: () => ({ warning: vi.fn(), error: vi.fn() }),
}));

import { ChartCloseDialog } from '../ChartCloseDialog';
import { useChartState } from '../useChartState';
import { useChartTradingActions } from '../useChartTradingActions';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const EXECUTION_ID = 'exec-1';
const POINT_INSIDE_CLOSE_BUTTON = 5;
const TRAILING_STOP_CLOSE_BUTTON = { x: 0, y: 0, size: 10 };
const STOP_LOSS_CLOSE_BUTTON: SLTPCloseButton = { orderIds: [EXECUTION_ID], x: 0, y: 0, width: 10, height: 10, type: 'stopLoss' };
const CLICK_TRAILING_STOP_X = 'click the X on the trailing stop line';
const CLICK_STOP_LOSS_X = 'click the X on the stop loss line';
const TRAILING_STOP_DIALOG_NAME = `trading.dialogs.chartDisableTrailingStop.title ${SYMBOL}`;
const TRAILING_STOP_CONFIRM_LABEL = 'trading.dialogs.chartDisableTrailingStop.submit';
const CANCEL_LABEL = 'common.cancel';

const openExecution: BackendExecution = {
  id: EXECUTION_ID,
  symbol: SYMBOL,
  side: 'LONG',
  entryPrice: '100',
  quantity: '0.01',
  stopLoss: '90',
  takeProfit: null,
  status: 'open',
  setupType: null,
  marketType: 'FUTURES',
  openedAt: new Date(0).toISOString(),
};

const chartManager = { markDirty: vi.fn(), getKlines: () => [] } as unknown as CanvasManager;

interface ChartCloseFlowProps {
  backendWalletId?: string;
  symbol?: string;
}

const ChartCloseFlow = ({ backendWalletId, symbol }: ChartCloseFlowProps): ReactElement => {
  const { state, actions } = useChartState({ klines: [] });
  const { orderToClose } = state;
  const { setOrderToClose } = actions;
  const allExecutions = [openExecution];
  const { handleOrderCloseRequest, handleConfirmCloseOrder } = useChartTradingActions({
    symbol,
    marketType: 'FUTURES',
    manager: chartManager,
    backendWalletId,
    backendExecutions: allExecutions,
    allExecutions,
    setOptimisticExecutions: vi.fn(),
    orderLoadingMapRef: useRef(new Map<string, number>()),
    orderFlashMapRef: useRef(new Map<string, number>()),
    closingSnapshotsRef: useRef(new Map<string, BackendExecution>()),
    setClosingVersion: vi.fn(),
    applyOptimistic: vi.fn(),
    clearOptimistic: vi.fn(),
    blockOrderId: vi.fn(),
    unblockOrderId: vi.fn(),
    latestKlinesPriceRef: useRef(0),
    setOrderToClose,
  });

  return (
    <>
      <button
        type="button"
        onClick={() => handleOrderCloseRequest(
          getClickedOrderId(POINT_INSIDE_CLOSE_BUTTON, POINT_INSIDE_CLOSE_BUTTON, [TRAILING_STOP_CLOSE_BUTTON], [], []),
        )}
      >
        {CLICK_TRAILING_STOP_X}
      </button>
      <button
        type="button"
        onClick={() => handleOrderCloseRequest(
          getClickedOrderId(POINT_INSIDE_CLOSE_BUTTON, POINT_INSIDE_CLOSE_BUTTON, [], [STOP_LOSS_CLOSE_BUTTON], []),
        )}
      >
        {CLICK_STOP_LOSS_X}
      </button>
      <ChartCloseDialog
        orderToClose={orderToClose}
        onOpenChange={(open) => !open && setOrderToClose(null)}
        onConfirmClose={() => { void handleConfirmCloseOrder(orderToClose); }}
        allExecutions={allExecutions}
        manager={chartManager}
        symbol={symbol ?? ''}
      />
    </>
  );
};

const chartCloseFlow = (props: ChartCloseFlowProps, queryClient: QueryClient): ReactElement => (
  <ChakraProvider value={defaultSystem}>
    <QueryClientProvider client={queryClient}>
      <ChartCloseFlow {...props} />
    </QueryClientProvider>
  </ChakraProvider>
);

const renderChartCloseFlow = (props: ChartCloseFlowProps = { backendWalletId: WALLET_ID, symbol: SYMBOL }) => {
  const queryClient = new QueryClient();
  const { rerender } = render(chartCloseFlow(props, queryClient));
  return { rerenderWith: (nextProps: ChartCloseFlowProps) => rerender(chartCloseFlow(nextProps, queryClient)) };
};

describe('chart close confirmation', () => {
  it('asks before turning the trailing stop off when the X on its line is clicked', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));

    const dialog = screen.getByRole('dialog', { name: TRAILING_STOP_DIALOG_NAME });
    expect(within(dialog).getByRole('button', { name: TRAILING_STOP_CONFIRM_LABEL })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: CANCEL_LABEL })).toBeEnabled();
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
  });

  it('turns the trailing stop off once for the symbol on the wallet when confirmed', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));
    const dialog = screen.getByRole('dialog', { name: TRAILING_STOP_DIALOG_NAME });
    await user.click(within(dialog).getByRole('button', { name: TRAILING_STOP_CONFIRM_LABEL }));

    expect(updateTrailingConfigMutate).toHaveBeenCalledTimes(1);
    expect(updateTrailingConfigMutate).toHaveBeenCalledWith({
      walletId: WALLET_ID,
      symbol: SYMBOL,
      useIndividualConfig: true,
      trailingStopEnabled: false,
    });
    expect(cancelProtectionOrder).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('leaves the trailing stop on when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));
    const dialog = screen.getByRole('dialog', { name: TRAILING_STOP_DIALOG_NAME });
    await user.click(within(dialog).getByRole('button', { name: CANCEL_LABEL }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
  });

  it('leaves the trailing stop on when the confirmation is dismissed with Escape', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));
    expect(screen.getByRole('dialog', { name: TRAILING_STOP_DIALOG_NAME })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: CLICK_TRAILING_STOP_X })).not.toBeInTheDocument());
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
  });

  it('does not turn the trailing stop off when the wallet is gone by the time it is confirmed', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));
    rerenderWith({ symbol: SYMBOL });
    const dialog = screen.getByRole('dialog', { name: TRAILING_STOP_DIALOG_NAME });
    await user.click(within(dialog).getByRole('button', { name: TRAILING_STOP_CONFIRM_LABEL }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
  });

  it('does not ask to turn the trailing stop off when the chart has no wallet', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow({ symbol: SYMBOL });

    await user.click(screen.getByRole('button', { name: CLICK_TRAILING_STOP_X }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
  });

  it('still asks before removing the stop loss and removes it only when confirmed', async () => {
    const user = userEvent.setup();
    renderChartCloseFlow();

    await user.click(screen.getByRole('button', { name: CLICK_STOP_LOSS_X }));
    const dialog = screen.getByRole('dialog', { name: /^trading\.dialogs\.chartRemoveSlTp\.title / });
    expect(cancelProtectionOrder).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: /^trading\.dialogs\.chartRemoveSlTp\.submit / }));

    expect(cancelProtectionOrder).toHaveBeenCalledTimes(1);
    expect(cancelProtectionOrder).toHaveBeenCalledWith([EXECUTION_ID], 'stopLoss');
    expect(updateTrailingConfigMutate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
