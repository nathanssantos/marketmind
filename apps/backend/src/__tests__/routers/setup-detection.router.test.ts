import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { setupTestDatabase, teardownTestDatabase, getTestDatabase, cleanupTables } from '../helpers/test-db';
import { createUnauthenticatedCaller } from '../helpers/test-caller';
import * as schema from '../../db/schema';

vi.mock('../../services/pine/PineStrategyLoader', () => {
  const mockStrategiesInternal = [
    {
      metadata: {
        id: 'test-strategy-1',
        name: 'Test Strategy 1',
        version: '1.0.0',
        description: 'A test strategy',
        author: 'Test Author',
        tags: ['test', 'strategy'],
        status: 'active',
        enabled: true,
        parameters: {},
        filters: {},
        recommendedTimeframes: { primary: '1h', secondary: ['4h'] },
      },
      source: '',
      filePath: 'test',
    },
    {
      metadata: {
        id: 'test-strategy-2',
        name: 'Test Strategy 2',
        version: '1.0.0',
        description: 'Another test strategy',
        author: 'Test Author',
        tags: ['test'],
        status: 'experimental',
        enabled: true,
        parameters: {},
        filters: {},
        recommendedTimeframes: { primary: '15m' },
      },
      source: '',
      filePath: 'test',
    },
    {
      metadata: {
        id: 'daily-strategy',
        name: 'Daily Strategy',
        version: '1.0.0',
        description: 'Tested on the daily timeframe',
        author: 'Test Author',
        tags: ['test'],
        status: 'active',
        enabled: true,
        parameters: {},
        filters: {},
        testedTimeframes: ['1d'],
      },
      source: '',
      filePath: 'test',
    },
  ];

  return {
    PineStrategyLoader: class {
      loadAll() {
        return Promise.resolve([...mockStrategiesInternal]);
      }

      loadAllCached() {
        return this.loadAll();
      }

      loadFromString(source: string) {
        return {
          metadata: { id: 'inline', name: 'Inline Strategy', version: '1.0.0', description: '', author: '', tags: [], status: 'active', enabled: true, parameters: {}, filters: {}, requiresTimeframes: [] },
          source,
          filePath: 'inline',
        };
      }
    },
  };
});

vi.mock('../../services/indicator-engine', () => ({
  detectSetups: vi.fn().mockResolvedValue([
    {
      setup: {
        type: 'test-strategy-1',
        direction: 'LONG',
        entryPrice: 50000,
        stopLoss: 49000,
        takeProfit: 52000,
        confidence: 75,
        riskRewardRatio: 2,
      },
      confidence: 75,
      strategyId: 'test-strategy-1',
    },
  ]),
}));

vi.mock('../../services/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
  },
}));

describe('Setup Detection Router', () => {
  let db: ReturnType<typeof getTestDatabase>;

  beforeAll(async () => {
    await setupTestDatabase();
    db = getTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await db.delete(schema.klines);
    await cleanupTables();
  });


  describe('listStrategies', () => {
    it('should list all strategies (public endpoint)', async () => {
      const caller = createUnauthenticatedCaller();

      const result = await caller.setupDetection.listStrategies();

      expect(result).toBeInstanceOf(Array);
      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('id');
      expect(result[0]).toHaveProperty('name');
      expect(result[0]).toHaveProperty('version');
      expect(result[0]).toHaveProperty('status');
    });

    it('should filter by includeStatuses', async () => {
      const caller = createUnauthenticatedCaller();

      const result = await caller.setupDetection.listStrategies({
        includeStatuses: ['active'],
      });

      expect(result.every(s => s.status === 'active')).toBe(true);
    });

    it('should filter by excludeStatuses', async () => {
      const caller = createUnauthenticatedCaller();

      const result = await caller.setupDetection.listStrategies({
        excludeStatuses: ['experimental'],
      });

      expect(result.every(s => s.status !== 'experimental')).toBe(true);
    });

    it('should include recommended timeframes', async () => {
      const caller = createUnauthenticatedCaller();

      const result = await caller.setupDetection.listStrategies();

      expect(result[0]).toHaveProperty('recommendedTimeframes');
      expect(result[0]!.recommendedTimeframes).toBeDefined();
    });
  });

  describe('tested timeframe', () => {


    it('is listed with each strategy, empty when it has none', async () => {
      const strategies = await createUnauthenticatedCaller().setupDetection.listStrategies();

      expect(strategies.map(({ id, testedTimeframes }) => ({ id, testedTimeframes }))).toEqual([
        { id: 'test-strategy-1', testedTimeframes: [] },
        { id: 'test-strategy-2', testedTimeframes: [] },
        { id: 'daily-strategy', testedTimeframes: ['1d'] },
      ]);
    });
  });
});
