import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { resetAllFiboStates } from '../../services/fibonacci-pyramid-evaluator';
import { pyramidingService } from '../../services/pyramiding';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const STOP_LOSS = 95;
const PRICE_AT_LEVEL_1 = 105;

describe('the Fibonacci levels a position has used', () => {
  let userId: string;
  let walletId: string;

  const openWallet = async (): Promise<string> => {
    const { id } = await createTestWallet({ userId });
    await getTestDatabase().insert(autoTradingConfig).values({
      id: `config-${id}`, userId, walletId: id, isEnabled: true, enabledSetupTypes: '[]',
      pyramidingEnabled: true, pyramidingMode: 'fibonacci',
    });
    return id;
  };

  const openPosition = (id: string, wallet = walletId) =>
    getTestDatabase().insert(tradeExecutions).values({
      id, userId, walletId: wallet, symbol: 'ETHUSDT', side: 'LONG', status: 'open', setupType: 'test',
      entryPrice: '100', stopLoss: String(STOP_LOSS), quantity: '1', openedAt: new Date(),
    });

  const levelUsedAt = async (price: number, wallet = walletId) => {
    const evaluation = await pyramidingService.evaluatePyramidByMode(userId, wallet, 'ETHUSDT', 'LONG', price, [], STOP_LOSS);
    return evaluation.canPyramid ? evaluation.fiboTriggerLevel : null;
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    resetAllFiboStates();
    userId = (await createTestUser()).user.id;
    walletId = await openWallet();
    await openPosition('first');
  });

  it('are free again for the position opened after a close', async () => {
    expect(await levelUsedAt(PRICE_AT_LEVEL_1)).toBe('1');
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, 'first'));
    await openPosition('second');

    expect(await levelUsedAt(PRICE_AT_LEVEL_1)).toBe('1');
  });

  it('are not shared with another wallet in the same symbol', async () => {
    const otherWallet = await openWallet();
    await openPosition('other', otherWallet);

    expect(await levelUsedAt(PRICE_AT_LEVEL_1)).toBe('1');

    expect(await levelUsedAt(PRICE_AT_LEVEL_1, otherWallet)).toBe('1');
  });

  it('stay used after an add is merged into the position', async () => {
    expect(await levelUsedAt(PRICE_AT_LEVEL_1)).toBe('1');
    await getTestDatabase().update(tradeExecutions).set({ quantity: '1.8' }).where(eq(tradeExecutions.id, 'first'));

    expect(await levelUsedAt(PRICE_AT_LEVEL_1)).toBeNull();
    expect(await levelUsedAt(107)).toBe('1.272');
  });
});
