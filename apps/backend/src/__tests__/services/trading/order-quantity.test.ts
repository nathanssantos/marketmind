import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../services/auto-trading/min-notional-filter', () => ({
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () =>
      new Map<string, { stepSize: number; minNotional: number }>([
        ['BTCUSDT', { stepSize: 0.001, minNotional: 5 }],
        ['ETHUSDT', { stepSize: 0.001, minNotional: 5 }],
      ]),
  }),
}));

vi.mock('../../../services/binance/binance-api-cache', () => ({
  guardBinanceCall: <T>(fn: () => Promise<T> | T) => Promise.resolve(fn()),
}));

const mockGetAccountInformationV3 = vi.fn();
const mockGetAccountInformation = vi.fn();
const mockGetConfiguredLeverage = vi.fn();

class MockLeverageUnavailableError extends Error {
  constructor(public readonly symbol: string) {
    super(`Could not determine configured leverage for ${symbol}.`);
    this.name = 'LeverageUnavailableError';
  }
}

vi.mock('../../../services/binance/binance-futures-client', () => ({
  createBinanceFuturesClient: () => ({
    getAccountInformationV3: mockGetAccountInformationV3,
  }),
  getConfiguredLeverage: (...args: unknown[]) => mockGetConfiguredLeverage(...args),
  LeverageUnavailableError: MockLeverageUnavailableError,
}));

vi.mock('../../../services/binance/binance-client', () => ({
  isPaperWallet: (w: { walletType?: string; apiKeyEncrypted?: string }) =>
    w.walletType === 'paper' || w.apiKeyEncrypted === 'paper-trading',
  createBinanceClient: () => ({
    getAccountInformation: mockGetAccountInformation,
  }),
}));

const { calculateQtyFromPercent } = await import('../../../services/trading/order-quantity');

const makeWallet = (overrides: Partial<Record<string, unknown>> = {}) =>
  ({
    id: 'w1',
    userId: 'u1',
    name: 'Wallet',
    walletType: 'live',
    apiKeyEncrypted: 'k',
    apiSecretEncrypted: 's',
    currentBalance: '1000',
    marketType: 'FUTURES',
    createdAt: new Date(),
    ...overrides,
  }) as unknown as Parameters<typeof calculateQtyFromPercent>[0]['wallet'];

describe('calculateQtyFromPercent', () => {
  it('paper wallet: uses DB balance and 1x leverage', async () => {
    const wallet = makeWallet({ walletType: 'paper', apiKeyEncrypted: 'paper-trading', currentBalance: '1000' });

    const result = await calculateQtyFromPercent({
      wallet,
      symbol: 'BTCUSDT',
      marketType: 'FUTURES',
      percent: 50,
      price: 100000,
    });

    expect(result.leverage).toBe(1);
    expect(result.balance).toBe(1000);
    expect(result.quantity).toBe('0.005');
    expect(result.notional).toBeCloseTo(500, 2);
  });

  it('live FUTURES 75% @ 10x → notional ≈ balance * 7.5 (boleta bug)', async () => {
    mockGetAccountInformationV3.mockResolvedValue({ availableBalance: '1000', positions: [] });
    mockGetConfiguredLeverage.mockResolvedValue(10);

    const wallet = makeWallet();

    const result = await calculateQtyFromPercent({
      wallet,
      symbol: 'BTCUSDT',
      marketType: 'FUTURES',
      percent: 75,
      price: 100000,
    });

    expect(result.leverage).toBe(10);
    expect(result.balance).toBe(1000);
    expect(result.notional).toBeCloseTo(7500, -1);
    expect(result.marginUsed).toBeCloseTo(750, -1);
  });

  it('rounds quantity to stepSize', async () => {
    mockGetAccountInformationV3.mockResolvedValue({ availableBalance: '1000', positions: [] });
    mockGetConfiguredLeverage.mockResolvedValue(5);

    const wallet = makeWallet();

    const result = await calculateQtyFromPercent({
      wallet,
      symbol: 'BTCUSDT',
      marketType: 'FUTURES',
      percent: 33.33,
      price: 50000,
    });

    expect(/^\d+\.\d{1,3}$/.test(result.quantity)).toBe(true);
  });

  it('reads leverage via getConfiguredLeverage (canonical V3 path)', async () => {
    mockGetAccountInformationV3.mockResolvedValue({ availableBalance: '1000', positions: [] });
    mockGetConfiguredLeverage.mockResolvedValue(20);

    const wallet = makeWallet();

    const result = await calculateQtyFromPercent({
      wallet,
      symbol: 'BTCUSDT',
      marketType: 'FUTURES',
      percent: 10,
      price: 100000,
    });

    expect(result.leverage).toBe(20);
    expect(mockGetConfiguredLeverage).toHaveBeenCalled();
  });

  it('throws PRECONDITION_FAILED when leverage is unavailable (no silent 1× fallback)', async () => {
    // Regression: previously fell back to 1x leverage and produced
    // 6.7% of intended notional on a 15× setup. Now we surface
    // the error so the renderer can disable the order button.
    mockGetAccountInformationV3.mockResolvedValue({ availableBalance: '1000', positions: [] });
    mockGetConfiguredLeverage.mockRejectedValue(new MockLeverageUnavailableError('BTCUSDT'));

    const wallet = makeWallet();

    await expect(
      calculateQtyFromPercent({
        wallet,
        symbol: 'BTCUSDT',
        marketType: 'FUTURES',
        percent: 50,
        price: 100000,
      }),
    ).rejects.toThrow(/Could not read leverage/i);
  });

  it('rejects percent out of range', async () => {
    const wallet = makeWallet({ walletType: 'paper', apiKeyEncrypted: 'paper-trading' });

    await expect(
      calculateQtyFromPercent({ wallet, symbol: 'BTCUSDT', marketType: 'FUTURES', percent: 0, price: 100000 }),
    ).rejects.toThrow();

    await expect(
      calculateQtyFromPercent({ wallet, symbol: 'BTCUSDT', marketType: 'FUTURES', percent: 101, price: 100000 }),
    ).rejects.toThrow();
  });

  it('rejects when live FUTURES balance is zero', async () => {
    mockGetAccountInformationV3.mockResolvedValue({ availableBalance: '0', positions: [] });

    const wallet = makeWallet();

    await expect(
      calculateQtyFromPercent({ wallet, symbol: 'BTCUSDT', marketType: 'FUTURES', percent: 50, price: 100000 }),
    ).rejects.toThrow();
  });

  it('rejects when notional is below minNotional', async () => {
    const wallet = makeWallet({ walletType: 'paper', apiKeyEncrypted: 'paper-trading', currentBalance: '1' });

    await expect(
      calculateQtyFromPercent({ wallet, symbol: 'BTCUSDT', marketType: 'FUTURES', percent: 1, price: 100000 }),
    ).rejects.toThrow(/minimum/i);
  });
});
