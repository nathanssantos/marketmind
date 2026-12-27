import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { positions, tradeExecutions, wallets, type TradeExecution, type Wallet } from '../../db/schema';
import type { OpportunityCostConfig, StaleTradeCheck } from '../../services/opportunity-cost-manager';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const exchange = vi.hoisted(() => ({
  submitFuturesOrder: vi.fn(),
  submitSpotOrder: vi.fn(),
  openBinanceFuturesClient: vi.fn(),
  getAccountInfo: vi.fn(),
  getPositions: vi.fn(),
  closePosition: vi.fn(),
}));

const symbolFilters = vi.hoisted(
  () => new Map([['BTCUSDT', { minNotional: 100, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
);

vi.mock('../../exchange', async () => {
  const actual = await vi.importActual<typeof import('../../exchange')>('../../exchange');
  return {
    ...actual,
    getFuturesClient: () => ({ getPosition: async () => ({ positionAmt: POSITION_QUANTITY, entryPrice: ENTRY_PRICE }), submitOrder: exchange.submitFuturesOrder, cancelOrder: vi.fn(), cancelAlgoOrder: vi.fn() }),
    getSpotClient: () => ({ submitOrder: exchange.submitSpotOrder, cancelOrder: vi.fn() }),
  };
});

vi.mock('../../services/min-notional-filter', async () => {
  const actual = await vi.importActual<typeof import('../../services/min-notional-filter')>(
    '../../services/min-notional-filter',
  );
  return {
    ...actual,
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => symbolFilters }),
  };
});

vi.mock('../../services/binance-futures-client', async () => {
  const actual = await vi.importActual<typeof import('../../services/binance-futures-client')>(
    '../../services/binance-futures-client',
  );
  return {
    ...actual,
    createBinanceFuturesClient: exchange.openBinanceFuturesClient,
    getAccountInfo: exchange.getAccountInfo,
    getPositions: exchange.getPositions,
    closePosition: exchange.closePosition,
    cancelAllFuturesAlgoOrders: vi.fn().mockResolvedValue(undefined),
  };
});

const { executeExit } = await import('../../services/position-monitor/exit-execution');
const { opportunityCostManagerService } = await import('../../services/opportunity-cost-manager');

const SYMBOL = 'BTCUSDT';
const ENTRY_PRICE = '50000';
const EXIT_PRICE = '50500';
const POSITION_QUANTITY = '0.01';
const BALANCE_BEFORE_CLOSE = 10000;
const EXCHANGE_BALANCE_AFTER_CLOSE = '10004.2';
const BALANCE_DECIMALS = 6;
const EXIT_ORDER_TIME = 1766780000000;

const filledFuturesExitOrder = {
  orderId: '4071234567',
  symbol: SYMBOL,
  status: 'FILLED',
  side: 'SELL' as const,
  type: 'MARKET',
  price: '0',
  avgPrice: EXIT_PRICE,
  origQty: POSITION_QUANTITY,
  executedQty: POSITION_QUANTITY,
  reduceOnly: true,
  time: EXIT_ORDER_TIME,
  updateTime: EXIT_ORDER_TIME,
};

const filledSpotExitOrder = {
  orderId: '9087654321',
  symbol: SYMBOL,
  status: 'FILLED',
  side: 'SELL' as const,
  type: 'MARKET',
  price: EXIT_PRICE,
  origQty: POSITION_QUANTITY,
  executedQty: POSITION_QUANTITY,
  time: EXIT_ORDER_TIME,
  updateTime: EXIT_ORDER_TIME,
};

const staleTradeConfig: OpportunityCostConfig = {
  opportunityCostEnabled: true,
  maxHoldingPeriodBars: 10,
  stalePriceThresholdPercent: 1,
  staleTradeAction: 'AUTO_CLOSE',
  timeBasedStopTighteningEnabled: false,
  timeTightenAfterBars: 0,
  timeTightenPercentPerBar: 0,
};

type WalletKind = 'live futures' | 'testnet futures' | 'paper futures' | 'live spot' | 'Interactive Brokers';

const walletOptionsByKind: Record<WalletKind, Partial<Parameters<typeof createTestWallet>[0]>> = {
  'live futures': { walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' },
  'testnet futures': { walletType: 'testnet', marketType: 'FUTURES', apiKey: 'testnet-key', apiSecret: 'testnet-secret' },
  'paper futures': { walletType: 'paper', marketType: 'FUTURES' },
  'live spot': { walletType: 'live', marketType: 'SPOT', apiKey: 'live-key', apiSecret: 'live-secret' },
  'Interactive Brokers': {
    walletType: 'live',
    marketType: 'SPOT',
    exchange: 'INTERACTIVE_BROKERS',
    apiKey: 'gateway-host',
    apiSecret: 'gateway-port',
  },
};

interface OpenPosition {
  wallet: Wallet;
  execution: TradeExecution;
  caller: TestCaller;
}

const openPositionOn = async (kind: WalletKind): Promise<OpenPosition> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, ...walletOptionsByKind[kind] });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    entryPrice: ENTRY_PRICE,
    quantity: POSITION_QUANTITY,
    marketType: wallet.marketType ?? 'FUTURES',
  });
  return { wallet, execution, caller: createAuthenticatedCaller(user, session) };
};

const toNumberOrNull = (value: string | null | undefined): number | null =>
  value === null || value === undefined ? null : parseFloat(value);

const readBalances = async (walletId: string) => {
  const [row] = await getTestDatabase().select().from(wallets).where(eq(wallets.id, walletId));
  return {
    currentBalance: toNumberOrNull(row?.currentBalance),
    totalWalletBalance: toNumberOrNull(row?.totalWalletBalance),
  };
};

const readClosedExecution = async (executionId: string) => {
  const [row] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return { status: row?.status, pnl: parseFloat(row?.pnl ?? '0') };
};

const staleTradeCheckFor = (execution: TradeExecution): StaleTradeCheck => ({
  executionId: execution.id,
  symbol: execution.symbol,
  side: execution.side,
  barsInTrade: 20,
  priceMovementPercent: 0,
  isStale: true,
  profitPercent: 1,
  currentPrice: parseFloat(EXIT_PRICE),
  recommendedAction: 'CLOSE',
});

const closePaths = {
  'manual close': async ({ execution, caller }: OpenPosition) => {
    await caller.trading.closeTradeExecution({ id: execution.id, exitPrice: EXIT_PRICE });
  },
  'software stop': async ({ execution }: OpenPosition) => {
    await executeExit(execution, parseFloat(EXIT_PRICE), 'TAKE_PROFIT');
  },
  'stale-trade auto close': async ({ execution }: OpenPosition) => {
    await opportunityCostManagerService.handleStalePosition(
      execution,
      staleTradeConfig,
      staleTradeCheckFor(execution),
      parseFloat(EXIT_PRICE),
    );
  },
  'auto-trading close': async ({ execution, caller }: OpenPosition) => {
    await caller.autoTrading.closeExecution({ executionId: execution.id, exitPrice: EXIT_PRICE });
  },
  'emergency stop': async ({ wallet, caller }: OpenPosition) => {
    await caller.autoTrading.emergencyStop({ walletId: wallet.id });
  },
} satisfies Record<string, (position: OpenPosition) => Promise<void>>;

type ClosePath = keyof typeof closePaths;

const exchangeReportedBalance = {
  currentBalance: parseFloat(EXCHANGE_BALANCE_AFTER_CLOSE),
  totalWalletBalance: parseFloat(EXCHANGE_BALANCE_AFTER_CLOSE),
};

describe('wallet balance after a close outside the user stream', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await cleanupTables();
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    exchange.submitFuturesOrder.mockResolvedValue(filledFuturesExitOrder);
    exchange.submitSpotOrder.mockResolvedValue(filledSpotExitOrder);
    exchange.openBinanceFuturesClient.mockReturnValue({});
    exchange.getAccountInfo.mockResolvedValue({ totalWalletBalance: EXCHANGE_BALANCE_AFTER_CLOSE });
    exchange.getPositions.mockResolvedValue([{ symbol: SYMBOL, positionAmt: POSITION_QUANTITY }]);
    exchange.closePosition.mockResolvedValue({ avgPrice: EXIT_PRICE });
  });

  describe('live Binance futures wallet', () => {
    const livePaths: ClosePath[] = [
      'manual close',
      'software stop',
      'emergency stop',
    ];

    it.each(livePaths)('%s stores the balance the exchange reports', async (path) => {
      const position = await openPositionOn('live futures');

      await closePaths[path](position);

      expect((await readClosedExecution(position.execution.id)).status).toBe('closed');
      expect(await readBalances(position.wallet.id)).toEqual(exchangeReportedBalance);
    });

    it('manual close on a testnet futures wallet stores the balance the exchange reports', async () => {
      const position = await openPositionOn('testnet futures');

      await closePaths['manual close'](position);

      expect((await readClosedExecution(position.execution.id)).status).toBe('closed');
      expect(await readBalances(position.wallet.id)).toEqual(exchangeReportedBalance);
    });

    it.each(livePaths)('%s leaves the stored balance untouched when the exchange balance cannot be read', async (path) => {
      exchange.getAccountInfo.mockRejectedValue(new Error('exchange unreachable'));
      const position = await openPositionOn('live futures');

      await closePaths[path](position);

      expect((await readClosedExecution(position.execution.id)).status).toBe('closed');
      expect(await readBalances(position.wallet.id)).toEqual({
        currentBalance: BALANCE_BEFORE_CLOSE,
        totalWalletBalance: null,
      });
    });
  });

  describe.each([
    {
      command: 'close',
      run: ({ execution, caller }: OpenPosition) => caller.autoTrading.closeExecution({ executionId: execution.id, exitPrice: EXIT_PRICE }),
      message: 'This only marks the trade as closed in the app and sends no order to the exchange. Close the position instead.',
    },
    {
      command: 'cancel',
      run: ({ execution, caller }: OpenPosition) => caller.autoTrading.cancelExecution({ executionId: execution.id }),
      message: 'This only marks the trade as cancelled in the app and sends no order to the exchange. Close the position instead.',
    },
  ])('auto-trading $command on a wallet that trades on an exchange', ({ run, message }) => {
    const REFUSAL = { code: 'BAD_REQUEST', message };
    const exchangeWallets: WalletKind[] = ['live futures', 'testnet futures', 'live spot', 'Interactive Brokers'];

    const readRows = async ({ wallet, execution }: OpenPosition) => {
      const database = getTestDatabase();
      return {
        execution: await database.select().from(tradeExecutions).where(eq(tradeExecutions.id, execution.id)),
        wallet: await database.select().from(wallets).where(eq(wallets.id, wallet.id)),
      };
    };

    it.each(exchangeWallets)('%s: is refused and writes nothing', async (kind) => {
      const position = await openPositionOn(kind);
      const rowsBefore = await readRows(position);

      await expect(run(position)).rejects.toMatchObject(REFUSAL);

      expect(position.execution.status).toBe('open');
      expect(await readRows(position)).toEqual(rowsBefore);
      for (const call of Object.values(exchange)) expect(call).not.toHaveBeenCalled();
    });

    it.each(exchangeWallets)('%s: gives the same refusal when the trade is already closed', async (kind) => {
      const position = await openPositionOn(kind);
      await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, position.execution.id));

      await expect(run(position)).rejects.toMatchObject(REFUSAL);
    });
  });

  describe('every other wallet keeps its own balance', () => {
    const locallyKeptCases: Array<[WalletKind, ClosePath]> = [
      ['paper futures', 'manual close'],
      ['paper futures', 'software stop'],
      ['paper futures', 'stale-trade auto close'],
      ['paper futures', 'auto-trading close'],
      ['live spot', 'manual close'],
      ['live spot', 'software stop'],
      ['Interactive Brokers', 'manual close'],
    ];

    it.each(locallyKeptCases)('%s wallet, %s: adds the recorded PnL and never asks the exchange', async (kind, path) => {
      const position = await openPositionOn(kind);

      await closePaths[path](position);

      const closed = await readClosedExecution(position.execution.id);
      const balances = await readBalances(position.wallet.id);
      expect(closed.status).toBe('closed');
      expect(closed.pnl).not.toBe(0);
      expect(balances.currentBalance).toBeCloseTo(BALANCE_BEFORE_CLOSE + closed.pnl, BALANCE_DECIMALS);
      expect(balances.totalWalletBalance).toBeCloseTo(BALANCE_BEFORE_CLOSE + closed.pnl, BALANCE_DECIMALS);
      expect(exchange.getAccountInfo).not.toHaveBeenCalled();
    });
  });

  describe('close of a row of the positions table', () => {
    const closePositionRowOn = async (kind: WalletKind) => {
      const { wallet, caller } = await openPositionOn(kind);
      const { id } = await caller.trading.createPosition({
        walletId: wallet.id,
        symbol: SYMBOL,
        side: 'LONG',
        entryPrice: ENTRY_PRICE,
        entryQty: POSITION_QUANTITY,
      });

      await caller.trading.closePosition({ id, exitPrice: EXIT_PRICE });

      const [row] = await getTestDatabase().select().from(positions).where(eq(positions.id, id));
      return { wallet, status: row?.status, pnl: parseFloat(row?.pnl ?? '0') };
    };

    it('stores the balance the exchange reports on a live Binance futures wallet', async () => {
      const { wallet, status } = await closePositionRowOn('live futures');

      expect(status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual(exchangeReportedBalance);
    });

    it('leaves the stored balance untouched on a live Binance futures wallet when the exchange balance cannot be read', async () => {
      exchange.getAccountInfo.mockRejectedValue(new Error('exchange unreachable'));

      const { wallet, status } = await closePositionRowOn('live futures');

      expect(status).toBe('closed');
      expect(await readBalances(wallet.id)).toEqual({
        currentBalance: BALANCE_BEFORE_CLOSE,
        totalWalletBalance: null,
      });
    });

    it.each<WalletKind>(['paper futures', 'live spot'])(
      'adds the recorded PnL on a %s wallet and never asks the exchange for the balance',
      async (kind) => {
        const { wallet, status, pnl } = await closePositionRowOn(kind);

        const balances = await readBalances(wallet.id);
        expect(status).toBe('closed');
        expect(pnl).not.toBe(0);
        expect(balances.currentBalance).toBeCloseTo(BALANCE_BEFORE_CLOSE + pnl, BALANCE_DECIMALS);
        expect(exchange.getAccountInfo).not.toHaveBeenCalled();
      },
    );
  });
});
