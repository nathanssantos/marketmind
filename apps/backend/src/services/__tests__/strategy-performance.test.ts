import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { StrategyPerformanceService } from '../executions/strategy-performance';

vi.mock('../../db', () => ({
  db: {
    query: {
      tradeExecutions: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      strategyPerformance: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
    },
    update: vi.fn(),
    insert: vi.fn(),
    select: vi.fn(),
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

describe('StrategyPerformanceService', () => {
  let service: StrategyPerformanceService;

  beforeEach(() => {
    service = new StrategyPerformanceService();
    vi.clearAllMocks();
  });

  describe('updatePerformance', () => {
    it('should return null if execution not found', async () => {
      const { db } = await import('../../db');
      vi.mocked(db.query.tradeExecutions.findFirst).mockResolvedValue(undefined);

      const result = await service.updatePerformance('non-existent-id');

      expect(result).toBeNull();
    });

    it('should return null if execution is not closed', async () => {
      const { db } = await import('../../db');
      vi.mocked(db.query.tradeExecutions.findFirst).mockResolvedValue({
        id: 'exec-1',
        closedAt: null,
        setupType: 'larry-williams-9-1',
        symbol: 'BTCUSDT',
      } as TradeExecution);

      const result = await service.updatePerformance('exec-1');

      expect(result).toBeNull();
    });

    it('should return null if execution has no setup type', async () => {
      const { db } = await import('../../db');
      vi.mocked(db.query.tradeExecutions.findFirst).mockResolvedValue({
        id: 'exec-1',
        closedAt: new Date(),
        setupType: null,
        symbol: 'BTCUSDT',
      } as TradeExecution);

      const result = await service.updatePerformance('exec-1');

      expect(result).toBeNull();
    });

    it('should handle errors during update', async () => {
      const { db } = await import('../../db');
      vi.mocked(db.query.tradeExecutions.findFirst).mockRejectedValue(new Error('DB error'));

      const result = await service.updatePerformance('exec-1');

      expect(result).toBeNull();
    });
  });
});
