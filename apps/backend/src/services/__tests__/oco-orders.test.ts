import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OCOOrderService } from '../protection/oco-orders';

vi.mock('../../db', () => ({
  db: {
    query: {
      wallets: {
        findFirst: vi.fn(),
      },
    },
  },
}));

vi.mock('../../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    trace: vi.fn(),
  },
}));

vi.mock('../binance/binance-client', () => ({
  createBinanceClient: vi.fn(),
  isPaperWallet: vi.fn((wallet) => wallet.walletType === 'paper'),
}));

describe('OCOOrderService', () => {
  let service: OCOOrderService;

  beforeEach(() => {
    service = new OCOOrderService();
    vi.clearAllMocks();
  });

  describe('createExitOCO', () => {
    it('should return null for paper wallet', async () => {
      const paperWallet = {
        id: 'wallet-1',
        walletType: 'paper',
        apiKeyEncrypted: 'paper-trading',
        apiSecretEncrypted: 'paper-trading',
      };

      const result = await service.createExitOCO({
        wallet: paperWallet as never,
        symbol: 'BTCUSDT',
        quantity: 0.1,
        stopLoss: 48000,
        takeProfit: 54000,
        side: 'LONG',
      });

      expect(result).toBeNull();
    });
  });
});
