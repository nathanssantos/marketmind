import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import type { AutoTradingConfig } from '../../db/schema';
import { RiskManagerService } from '../../services/executions/risk-manager';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet, DEFAULT_PYRAMID_CONFIG, DEFAULT_TRAILING_STOP_USER_CONFIG, DEFAULT_VOLUME_FILTER_CONFIG, DEFAULT_ADDITIONAL_FILTERS_CONFIG } from '../helpers/test-fixtures';

describe('RiskManagerService', () => {
  let riskManagerService: RiskManagerService;

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    riskManagerService = new RiskManagerService();
  });

  describe('validateNewPosition', () => {
    it('should reject when wallet not found', async () => {
      const config = {
        id: 'config-1',
        userId: 'user-1',
        walletId: 'nonexistent',
        isEnabled: true,
        maxConcurrentPositions: 5,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: '[]',
        positionSizing: 'percentage',
        leverage: 1,
        marginType: 'ISOLATED' as const,
        positionMode: 'ONE_WAY' as const,
        useLimitOrders: false,
        useStochasticFilter: true,
        useMomentumTimingFilter: true,
        useAdxFilter: true,
        useTrendFilter: true,
        useMtfFilter: false,
        useBtcCorrelationFilter: false,
        useMarketRegimeFilter: false,
        useVolumeFilter: false,
        useFundingFilter: false,
        useConfluenceScoring: false,
        confluenceMinScore: 60,
        maxDrawdownEnabled: false,
        maxDrawdownPercent: '15',
        marginTopUpEnabled: false,
        marginTopUpThreshold: '30',
        marginTopUpPercent: '10',
        marginTopUpMaxCount: 3,
        positionSizePercent: '10',
        maxGlobalExposurePercent: '100.00',
        tpCalculationMode: 'default' as const,
        fibonacciTargetLevel: 'auto' as const,
        fibonacciTargetLevelLong: '2' as const,
        fibonacciTargetLevelShort: '1.272' as const,
        fibonacciSwingRange: 'nearest' as const,
        minRiskRewardRatioLong: '1.00',
        minRiskRewardRatioShort: '1.00',
        maxFibonacciEntryProgressPercentLong: '100',
        maxFibonacciEntryProgressPercentShort: '100',
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '4h' as const,
        dynamicSymbolExcluded: null,
        enableAutoRotation: true,
        trailingStopMode: 'local' as const,
        trailingStopEnabled: true,
        ...DEFAULT_TRAILING_STOP_USER_CONFIG,
        opportunityCostEnabled: false,
        maxHoldingPeriodBars: 20,
        stalePriceThresholdPercent: '0.5',
        staleTradeAction: 'ALERT_ONLY' as const,
        timeBasedStopTighteningEnabled: false,
        timeTightenAfterBars: 10,
        timeTightenPercentPerBar: '5',
        ...DEFAULT_PYRAMID_CONFIG,
        ...DEFAULT_VOLUME_FILTER_CONFIG,
        ...DEFAULT_ADDITIONAL_FILTERS_CONFIG,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as AutoTradingConfig;

      const result = await riskManagerService.validateNewPosition({ walletId: 'nonexistent', config: config, entry: { side: 'LONG', entryPrice: 1, quantity: 1000 } });

      expect(result.isValid).toBe(false);
      expect(result.reason!).toBe('Wallet not found');
    });

    it('should reject when max concurrent positions reached', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id });
      const db = getTestDatabase();

      await db.insert(autoTradingConfig).values({
        id: 'config-1',
        userId: user.id,
        walletId: wallet.id,
        isEnabled: true,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: JSON.stringify(['larry-williams-9.1']),
        maxConcurrentPositions: 2,
      });

      await db.insert(tradeExecutions).values([
        {
          id: 'exec-1',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'BTCUSDT',
          side: 'LONG',
          entryPrice: '50000',
          quantity: '0.1',
          status: 'open',
          openedAt: new Date(),
        },
        {
          id: 'exec-2',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'ETHUSDT',
          side: 'LONG',
          entryPrice: '3000',
          quantity: '1',
          status: 'open',
          openedAt: new Date(),
        },
      ]);

      const config = {
        id: 'config-1',
        userId: user.id,
        walletId: wallet.id,
        isEnabled: true,
        maxConcurrentPositions: 2,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: '[]',
        positionSizing: 'percentage',
        leverage: 1,
        marginType: 'ISOLATED' as const,
        positionMode: 'ONE_WAY' as const,
        useLimitOrders: false,
        useStochasticFilter: true,
        useMomentumTimingFilter: true,
        useAdxFilter: true,
        useTrendFilter: true,
        useMtfFilter: false,
        useBtcCorrelationFilter: false,
        useMarketRegimeFilter: false,
        useVolumeFilter: false,
        useFundingFilter: false,
        useConfluenceScoring: false,
        confluenceMinScore: 60,
        maxDrawdownEnabled: false,
        maxDrawdownPercent: '15',
        marginTopUpEnabled: false,
        marginTopUpThreshold: '30',
        marginTopUpPercent: '10',
        marginTopUpMaxCount: 3,
        positionSizePercent: '10',
        maxGlobalExposurePercent: '100.00',
        tpCalculationMode: 'default' as const,
        fibonacciTargetLevel: 'auto' as const,
        fibonacciTargetLevelLong: '2' as const,
        fibonacciTargetLevelShort: '1.272' as const,
        fibonacciSwingRange: 'nearest' as const,
        minRiskRewardRatioLong: '1.00',
        minRiskRewardRatioShort: '1.00',
        maxFibonacciEntryProgressPercentLong: '100',
        maxFibonacciEntryProgressPercentShort: '100',
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '4h' as const,
        dynamicSymbolExcluded: null,
        enableAutoRotation: true,
        trailingStopMode: 'local' as const,
        trailingStopEnabled: true,
        ...DEFAULT_TRAILING_STOP_USER_CONFIG,
        opportunityCostEnabled: false,
        maxHoldingPeriodBars: 20,
        stalePriceThresholdPercent: '0.5',
        staleTradeAction: 'ALERT_ONLY' as const,
        timeBasedStopTighteningEnabled: false,
        timeTightenAfterBars: 10,
        timeTightenPercentPerBar: '5',
        ...DEFAULT_PYRAMID_CONFIG,
        ...DEFAULT_VOLUME_FILTER_CONFIG,
        ...DEFAULT_ADDITIONAL_FILTERS_CONFIG,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as AutoTradingConfig;

      const result = await riskManagerService.validateNewPosition({ walletId: wallet.id, config: config, entry: { side: 'LONG', entryPrice: 1, quantity: 1000 } });

      expect(result.isValid).toBe(false);
      expect(result.reason!).toContain('Maximum concurrent positions reached');
    });

    it('should reject when position size exceeds maximum', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const config = {
        id: 'config-1',
        userId: user.id,
        walletId: wallet.id,
        isEnabled: true,
        maxConcurrentPositions: 5,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: '[]',
        positionSizing: 'percentage',
        leverage: 1,
        marginType: 'ISOLATED' as const,
        positionMode: 'ONE_WAY' as const,
        useLimitOrders: false,
        useStochasticFilter: true,
        useMomentumTimingFilter: true,
        useAdxFilter: true,
        useTrendFilter: true,
        useMtfFilter: false,
        useBtcCorrelationFilter: false,
        useMarketRegimeFilter: false,
        useVolumeFilter: false,
        useFundingFilter: false,
        useConfluenceScoring: false,
        confluenceMinScore: 60,
        maxDrawdownEnabled: false,
        maxDrawdownPercent: '15',
        marginTopUpEnabled: false,
        marginTopUpThreshold: '30',
        marginTopUpPercent: '10',
        marginTopUpMaxCount: 3,
        positionSizePercent: '10',
        maxGlobalExposurePercent: '100.00',
        tpCalculationMode: 'default' as const,
        fibonacciTargetLevel: 'auto' as const,
        fibonacciTargetLevelLong: '2' as const,
        fibonacciTargetLevelShort: '1.272' as const,
        fibonacciSwingRange: 'nearest' as const,
        minRiskRewardRatioLong: '1.00',
        minRiskRewardRatioShort: '1.00',
        maxFibonacciEntryProgressPercentLong: '100',
        maxFibonacciEntryProgressPercentShort: '100',
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '4h' as const,
        dynamicSymbolExcluded: null,
        enableAutoRotation: true,
        trailingStopMode: 'local' as const,
        trailingStopEnabled: true,
        ...DEFAULT_TRAILING_STOP_USER_CONFIG,
        opportunityCostEnabled: false,
        maxHoldingPeriodBars: 20,
        stalePriceThresholdPercent: '0.5',
        staleTradeAction: 'ALERT_ONLY' as const,
        timeBasedStopTighteningEnabled: false,
        timeTightenAfterBars: 10,
        timeTightenPercentPerBar: '5',
        ...DEFAULT_PYRAMID_CONFIG,
        ...DEFAULT_VOLUME_FILTER_CONFIG,
        ...DEFAULT_ADDITIONAL_FILTERS_CONFIG,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as AutoTradingConfig;

      const result = await riskManagerService.validateNewPosition({ walletId: wallet.id, config: config, entry: { side: 'LONG', entryPrice: 1, quantity: 2000 } });

      expect(result.isValid).toBe(false);
      expect(result.reason!).toContain('Position size exceeds maximum');
    });

    it('should allow valid position', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const config = {
        id: 'config-1',
        userId: user.id,
        walletId: wallet.id,
        isEnabled: true,
        maxConcurrentPositions: 5,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: '[]',
        positionSizing: 'percentage',
        leverage: 1,
        marginType: 'ISOLATED' as const,
        positionMode: 'ONE_WAY' as const,
        useLimitOrders: false,
        useStochasticFilter: true,
        useMomentumTimingFilter: true,
        useAdxFilter: true,
        useTrendFilter: true,
        useMtfFilter: false,
        useBtcCorrelationFilter: false,
        useMarketRegimeFilter: false,
        useVolumeFilter: false,
        useFundingFilter: false,
        useConfluenceScoring: false,
        confluenceMinScore: 60,
        maxDrawdownEnabled: false,
        maxDrawdownPercent: '15',
        marginTopUpEnabled: false,
        marginTopUpThreshold: '30',
        marginTopUpPercent: '10',
        marginTopUpMaxCount: 3,
        positionSizePercent: '10',
        maxGlobalExposurePercent: '100.00',
        tpCalculationMode: 'default' as const,
        fibonacciTargetLevel: 'auto' as const,
        fibonacciTargetLevelLong: '2' as const,
        fibonacciTargetLevelShort: '1.272' as const,
        fibonacciSwingRange: 'nearest' as const,
        minRiskRewardRatioLong: '1.00',
        minRiskRewardRatioShort: '1.00',
        maxFibonacciEntryProgressPercentLong: '100',
        maxFibonacciEntryProgressPercentShort: '100',
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '4h' as const,
        dynamicSymbolExcluded: null,
        enableAutoRotation: true,
        trailingStopMode: 'local' as const,
        trailingStopEnabled: true,
        ...DEFAULT_TRAILING_STOP_USER_CONFIG,
        opportunityCostEnabled: false,
        maxHoldingPeriodBars: 20,
        stalePriceThresholdPercent: '0.5',
        staleTradeAction: 'ALERT_ONLY' as const,
        timeBasedStopTighteningEnabled: false,
        timeTightenAfterBars: 10,
        timeTightenPercentPerBar: '5',
        ...DEFAULT_PYRAMID_CONFIG,
        ...DEFAULT_VOLUME_FILTER_CONFIG,
        ...DEFAULT_ADDITIONAL_FILTERS_CONFIG,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as AutoTradingConfig;

      const result = await riskManagerService.validateNewPosition({ walletId: wallet.id, config: config, entry: { side: 'LONG', entryPrice: 1, quantity: 1000 } });

      expect(result.isValid).toBe(true);
    });

    it('should apply the configured maximum of concurrent positions', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });
      const db = getTestDatabase();

      await db.insert(tradeExecutions).values([
        {
          id: 'exec-1',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'BTCUSDT',
          side: 'LONG',
          entryPrice: '50000',
          quantity: '0.1',
          status: 'open',
          openedAt: new Date(),
        },
        {
          id: 'exec-2',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'ETHUSDT',
          side: 'LONG',
          entryPrice: '3000',
          quantity: '1',
          status: 'open',
          openedAt: new Date(),
        },
      ]);

      const config = {
        id: 'config-1',
        userId: user.id,
        walletId: wallet.id,
        isEnabled: true,
        maxConcurrentPositions: 2,
        maxPositionSize: '15',
        dailyLossLimit: '5',
        enabledSetupTypes: '[]',
        positionSizing: 'percentage',
        leverage: 1,
        marginType: 'ISOLATED' as const,
        positionMode: 'ONE_WAY' as const,
        useLimitOrders: false,
        useStochasticFilter: true,
        useMomentumTimingFilter: true,
        useAdxFilter: true,
        useTrendFilter: true,
        useMtfFilter: false,
        useBtcCorrelationFilter: false,
        useMarketRegimeFilter: false,
        useVolumeFilter: false,
        useFundingFilter: false,
        useConfluenceScoring: false,
        confluenceMinScore: 60,
        maxDrawdownEnabled: false,
        maxDrawdownPercent: '15',
        marginTopUpEnabled: false,
        marginTopUpThreshold: '30',
        marginTopUpPercent: '10',
        marginTopUpMaxCount: 3,
        positionSizePercent: '10',
        maxGlobalExposurePercent: '100.00',
        tpCalculationMode: 'default' as const,
        fibonacciTargetLevel: 'auto' as const,
        fibonacciTargetLevelLong: '2' as const,
        fibonacciTargetLevelShort: '1.272' as const,
        fibonacciSwingRange: 'nearest' as const,
        minRiskRewardRatioLong: '1.00',
        minRiskRewardRatioShort: '1.00',
        maxFibonacciEntryProgressPercentLong: '100',
        maxFibonacciEntryProgressPercentShort: '100',
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '4h' as const,
        dynamicSymbolExcluded: null,
        enableAutoRotation: true,
        trailingStopMode: 'local' as const,
        trailingStopEnabled: true,
        ...DEFAULT_TRAILING_STOP_USER_CONFIG,
        opportunityCostEnabled: false,
        maxHoldingPeriodBars: 20,
        stalePriceThresholdPercent: '0.5',
        staleTradeAction: 'ALERT_ONLY' as const,
        timeBasedStopTighteningEnabled: false,
        timeTightenAfterBars: 10,
        timeTightenPercentPerBar: '5',
        ...DEFAULT_PYRAMID_CONFIG,
        ...DEFAULT_VOLUME_FILTER_CONFIG,
        ...DEFAULT_ADDITIONAL_FILTERS_CONFIG,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as AutoTradingConfig;

      const result = await riskManagerService.validateNewPosition({ walletId: wallet.id, config, entry: { side: 'LONG', entryPrice: 1, quantity: 1000 } });

      expect(result.isValid).toBe(false);
      expect(result.reason!).toContain('Maximum concurrent positions reached (2)');
    });
  });

  describe('getCurrentExposure', () => {
    it('should return zero exposure when no positions', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const exposure = await riskManagerService.getCurrentExposure(wallet.id);

      expect(exposure.totalValue).toBe(0);
      expect(exposure.openPositionsCount).toBe(0);
      expect(exposure.utilizationPercent).toBe(0);
    });

    it('should calculate exposure correctly', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });
      const db = getTestDatabase();

      await db.insert(tradeExecutions).values([
        {
          id: 'exec-1',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'BTCUSDT',
          side: 'LONG',
          entryPrice: '50000',
          quantity: '0.1',
          status: 'open',
          openedAt: new Date(),
        },
      ]);

      const exposure = await riskManagerService.getCurrentExposure(wallet.id);

      expect(exposure.totalValue).toBe(5000);
      expect(exposure.openPositionsCount).toBe(1);
      expect(exposure.maxAllowed).toBe(10000);
      expect(exposure.utilizationPercent).toBe(50);
    });

    it('should return zeros for nonexistent wallet', async () => {
      const exposure = await riskManagerService.getCurrentExposure('nonexistent');

      expect(exposure.totalValue).toBe(0);
      expect(exposure.maxAllowed).toBe(0);
      expect(exposure.utilizationPercent).toBe(0);
      expect(exposure.openPositionsCount).toBe(0);
    });
  });

  describe('getDailyPnL', () => {
    it('should return zero when no trades today', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const pnl = await riskManagerService.getDailyPnL(wallet.id);

      expect(pnl.pnl).toBe(0);
    });

    it('should calculate daily PnL from closed trades', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });
      const db = getTestDatabase();

      await db.insert(tradeExecutions).values([
        {
          id: 'exec-1',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'BTCUSDT',
          side: 'LONG',
          entryPrice: '50000',
          exitPrice: '51000',
          quantity: '0.1',
          pnl: '100',
          status: 'closed',
          openedAt: new Date(),
          closedAt: new Date(),
        },
        {
          id: 'exec-2',
          userId: user.id,
          walletId: wallet.id,
          symbol: 'ETHUSDT',
          side: 'LONG',
          entryPrice: '3000',
          exitPrice: '2900',
          quantity: '1',
          pnl: '-100',
          status: 'closed',
          openedAt: new Date(),
          closedAt: new Date(),
        },
      ]);

      const pnl = await riskManagerService.getDailyPnL(wallet.id);

      expect(pnl.pnl).toBe(0);
    });

    it('should return zeros for nonexistent wallet', async () => {
      const pnl = await riskManagerService.getDailyPnL('nonexistent');

      expect(pnl.pnl).toBe(0);
      expect(pnl.limit).toBe(0);
      expect(pnl.percentUsed).toBe(0);
    });
  });

  describe('checkDrawdown', () => {
    it('should detect no drawdown', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const result = await riskManagerService.checkDrawdown(wallet, 15);

      expect(result.currentDrawdown).toBe(0);
      expect(result.maxDrawdown).toBe(15);
      expect(result.isExceeded).toBe(false);
    });

    it('should detect exceeded drawdown', async () => {
      const { user } = await createTestUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      await db.insert(tradeExecutions).values({
        id: 'loss', userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', side: 'LONG', entryPrice: '50000', quantity: '0.1',
        status: 'closed', exitPrice: '30000', pnl: '-2000', openedAt: new Date(), closedAt: new Date(),
      });

      const result = await riskManagerService.checkDrawdown(wallet, 15);

      expect(result.currentDrawdown).toBe(20);
      expect(result.maxDrawdown).toBe(15);
      expect(result.isExceeded).toBe(true);
    });
  });

  describe('validateDrawdownForNewPosition', () => {
    it('should allow position when drawdown within limits', async () => {
      const { user } = await createTestUser();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      const result = await riskManagerService.validateDrawdownForNewPosition(wallet, 15);

      expect(result.isValid).toBe(true);
    });

    it('should reject position when drawdown exceeded', async () => {
      const { user } = await createTestUser();
      const db = getTestDatabase();
      const wallet = await createTestWallet({ userId: user.id, initialBalance: '10000' });

      await db.insert(tradeExecutions).values({
        id: 'loss', userId: user.id, walletId: wallet.id, symbol: 'BTCUSDT', side: 'LONG', entryPrice: '50000', quantity: '0.1',
        status: 'closed', exitPrice: '30000', pnl: '-2000', openedAt: new Date(), closedAt: new Date(),
      });

      const result = await riskManagerService.validateDrawdownForNewPosition(wallet, 15);

      expect(result.isValid).toBe(false);
      expect(result.reason!).toContain('Maximum drawdown limit exceeded');
    });
  });

  describe('validateOrderSize', () => {
    it('should validate order within limits', async () => {
      const result = await riskManagerService.validateOrderSize(10000, 1000, 15);

      expect(result.isValid).toBe(true);
    });

    it('should reject order exceeding limits', async () => {
      const result = await riskManagerService.validateOrderSize(10000, 2000, 15);

      expect(result.isValid).toBe(false);
      expect(result.reason!).toContain('exceeds maximum');
    });
  });
});
