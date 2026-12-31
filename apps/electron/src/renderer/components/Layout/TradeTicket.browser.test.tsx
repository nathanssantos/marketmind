import { ChakraProvider } from '@chakra-ui/react';
import { system } from '@marketmind/tokens';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ColorModeProvider } from '@renderer/components/ui/color-mode';
import { DEFAULT_ROW_HEIGHT, GRID_MARGIN, TRADING_RAIL_ROWS } from '@shared/types/layout';

vi.mock('react-i18next', async () => {
  const { default: texts } = await import('@renderer/locales/en/translation.json');
  const textOf = (key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], texts);
  return { useTranslation: () => ({ t: (key: string) => textOf(key) ?? key, i18n: { language: 'en' } }) };
});
vi.mock('@renderer/hooks/useActiveWallet', () => ({
  useActiveWallet: () => ({ activeWallet: { id: 'w1', currentBalance: '10000', walletType: 'paper', exchange: 'BINANCE', currency: 'USDT', marketType: 'FUTURES' }, exchangeId: 'BINANCE', isIB: false }),
}));
vi.mock('@renderer/hooks/useBookTicker', () => ({ useBookTicker: () => ({ bidPrice: 49_950, askPrice: 50_050 }) }));
vi.mock('@renderer/hooks/useBackendFuturesTrading', () => ({ useBackendFuturesTrading: () => ({ cancelAllOrders: vi.fn(), isCancellingAllOrders: false }) }));
vi.mock('@renderer/hooks/useBackendTradingMutations', () => ({ useBackendTradingMutations: () => ({ createOrder: vi.fn(), isCreatingOrder: false }) }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '0.1000', leverage: 5, balance: 10_000, isReady: true, notReadyReason: null, tickSize: 0.1, stepSize: 0.001, minNotional: 5, sizePercent: 10 }),
}));
vi.mock('@renderer/hooks/useLeverageBrackets', () => ({ useLeverageBrackets: () => undefined }));
vi.mock('@renderer/hooks/useSymbolOpenPosition', () => ({ useSymbolOpenPosition: () => null }));
vi.mock('@renderer/hooks/useWalletFees', () => ({ useWalletFees: () => ({ maker: 0.0002, taker: 0.0005, vipLevel: 0, hasBnbDiscount: false, isLoaded: true }) }));
vi.mock('@renderer/hooks/useTradingMarketType', () => ({ useTradingMarketType: () => 'FUTURES' }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/store/quickTradeStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useQuickTradeStore: (selector?: (s: unknown) => unknown) => {
    const state = {
      sizePercent: 10,
      setSizePercent: vi.fn(),
      pendingPrefill: null,
      prefillFromDrawing: vi.fn(),
      consumePrefill: () => null,
    };
    return typeof selector === 'function' ? selector(state) : state;
  },
}));
vi.mock('@renderer/store/priceStore', async (importOriginal) => ({ ...(await importOriginal<object>()), usePricesForSymbols: () => ({ BTCUSDT: 50_000 }) }));
vi.mock('@renderer/store/preferencesStore', async (importOriginal) => {
  const original = await importOriginal<object>();
  const usePref = <T,>(_key: string, initialValue: T): [T, (value: T) => void] => [initialValue, () => undefined];
  const usePreferencesStore = Object.assign(
    (selector?: (state: Record<string, unknown>) => unknown) => {
      const state = { isHydrated: true, chart: {}, ui: {}, trading: {} };
      return typeof selector === 'function' ? selector(state) : state;
    },
    { getState: () => ({ isHydrated: true, chart: {}, ui: {}, trading: {}, set: () => undefined }) },
  );
  return { ...original, useTradingPref: usePref, useUIPref: usePref, useChartPref: usePref, usePreferencesStore };
});
vi.mock('@renderer/utils/trpc', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  trpc: {
    useUtils: () => ({}),
    auth: { me: { useQuery: () => ({ data: { id: 'u' }, isLoading: false, error: null }) } },
    preferences: {
      getByCategory: { useQuery: () => ({ data: {}, isLoading: false, isSuccess: true, error: null }) },
      set: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) },
    },
    stocks: {
      marketStatus: { useQuery: () => ({ data: undefined }) },
      shortability: { useQuery: () => ({ data: undefined }) },
      commissionEstimate: { useQuery: () => ({ data: undefined }) },
    },
  },
}));
vi.mock('./GridOrderPopover', () => ({ GridOrderPopover: ({ triggerElement }: { triggerElement?: React.ReactNode }) => <div>{triggerElement}</div> }));
vi.mock('./TrailingStopPopover', () => ({ TrailingStopPopover: ({ triggerElement }: { triggerElement?: React.ReactNode }) => <div>{triggerElement}</div> }));
vi.mock('./LeveragePopover', () => ({ LeveragePopover: () => <div style={{ height: 20 }} /> }));

import { TradeTicketActions } from './ticket/TradeTicketActions';

const PANEL_PADDING_PX = 6;
const TICKET_PANEL_WIDTH_PX = 432;
const NARROW_TICKET_PANEL_WIDTH_PX = 300;
const TWO_LINE_TICKET_PANEL_WIDTH_PX = 190;

const panelHeightPx = (rows: number): number => rows * DEFAULT_ROW_HEIGHT + (rows - 1) * GRID_MARGIN[1];

describe('TradeTicket panel height', () => {
  const showTicket = (width: number): HTMLElement => render(
    <ChakraProvider value={system}>
      <ColorModeProvider>
        <div style={{ width, height: panelHeightPx(TRADING_RAIL_ROWS.ticket), padding: PANEL_PADDING_PX, overflow: 'auto', boxSizing: 'border-box' }} data-testid="ticket-panel">
          <TradeTicketActions symbol="BTCUSDT" marketType="FUTURES" />
        </div>
      </ColorModeProvider>
    </ChakraProvider>,
  ).container;

  it('fits the whole ticket in the default panel', () => {
    const container = showTicket(TICKET_PANEL_WIDTH_PX);

    const panel = container.querySelector('[data-testid="ticket-panel"]') as HTMLDivElement;
    const submit = container.querySelector('[data-testid="trade-ticket-submit"]') as HTMLButtonElement;
    expect(submit.getBoundingClientRect().bottom).toBeLessThanOrEqual(panel.getBoundingClientRect().bottom);
    expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
  });

  const showActions = (width: number): DOMRect[] =>
    [...showTicket(width).querySelectorAll('[data-testid="trade-ticket-actions"] button')].map((action) => action.getBoundingClientRect());

  it('keeps its actions together on the left when they take two lines', () => {
    const [cancel, grid, trailing] = showActions(TWO_LINE_TICKET_PANEL_WIDTH_PX) as [DOMRect, DOMRect, DOMRect];
    expect(trailing.top).toBeGreaterThanOrEqual(cancel.bottom);
    expect(trailing.left).toBe(cancel.left);
    expect(grid.left - cancel.right).toBeLessThanOrEqual(PANEL_PADDING_PX);
  });

  it.each([TICKET_PANEL_WIDTH_PX, NARROW_TICKET_PANEL_WIDTH_PX])('keeps its three actions on one line in a panel of %i px', (width) => {
    const actions = showActions(width);
    expect(actions).toHaveLength(3);
    expect(Math.max(...actions.map(({ top }) => top))).toBeLessThan(Math.min(...actions.map(({ bottom }) => bottom)));
  });
});
