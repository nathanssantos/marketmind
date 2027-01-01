import { TRPCError } from '@trpc/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestDatabase, teardownTestDatabase, cleanupTables } from '../helpers/test-db';
import { createAuthenticatedUser } from '../helpers/test-fixtures';
import { createAuthenticatedCaller, createUnauthenticatedCaller } from '../helpers/test-caller';

describe('Fees Router', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
  });

  describe('forWallet', () => {
    it('should return fees for a paper wallet', async () => {
      const { user, session } = await createAuthenticatedUser();
      const caller = createAuthenticatedCaller(user, session);

      const wallet = await caller.wallet.createPaper({ name: 'Test Wallet' });

      const result = await caller.fees.forWallet({ walletId: wallet.id });

      expect(result.spot).toBeDefined();
      expect(result.spot.maker).toBeGreaterThanOrEqual(0);
      expect(result.spot.taker).toBeGreaterThanOrEqual(0);

      expect(result.futures).toBeDefined();
      expect(result.futures.maker).toBeGreaterThanOrEqual(0);
      expect(result.futures.taker).toBeGreaterThanOrEqual(0);

      expect(result.vipLevel).toBeDefined();
      expect(typeof result.hasBnbDiscount).toBe('boolean');
      expect(result.lastUpdated).toBeDefined();
    });

    it('should throw NOT_FOUND for non-existent wallet', async () => {
      const { user, session } = await createAuthenticatedUser();
      const caller = createAuthenticatedCaller(user, session);

      await expect(caller.fees.forWallet({ walletId: 'non-existent' })).rejects.toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' })
      );
    });

    it('should throw NOT_FOUND when wallet belongs to another user', async () => {
      const { user: user1, session: session1 } = await createAuthenticatedUser({ email: 'user1@test.com' });
      const { user: user2, session: session2 } = await createAuthenticatedUser({ email: 'user2@test.com' });

      const caller1 = createAuthenticatedCaller(user1, session1);
      const caller2 = createAuthenticatedCaller(user2, session2);

      const wallet = await caller1.wallet.createPaper({ name: 'User1 Wallet' });

      await expect(caller2.fees.forWallet({ walletId: wallet.id })).rejects.toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' })
      );
    });

    it('should require authentication', async () => {
      const caller = createUnauthenticatedCaller();

      await expect(caller.fees.forWallet({ walletId: 'any' })).rejects.toThrow(TRPCError);
    });
  });
});
