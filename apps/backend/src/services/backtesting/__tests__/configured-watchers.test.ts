import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AutoTradingConfig } from '../../../db/schema';

let queryResults: Record<string, unknown[]> = {};
let queryCallIndex = 0;

const createChain = () => {
  const resolveResult = () => {
    const result = queryResults[`call-${queryCallIndex}`] ?? [];
    queryCallIndex++;
    return Promise.resolve(result);
  };

  const chainObj: Record<string, unknown> = {};

  chainObj.limit = () => resolveResult();

  chainObj.where = () => {
    return {
      limit: () => resolveResult(),
      then: (resolve: (val: unknown) => void, reject: (err: unknown) => void) => {
        return resolveResult().then(resolve, reject);
      },
    };
  };

  chainObj.from = () => chainObj;

  return chainObj;
};

vi.mock('../../../db', () => ({
  db: {
    select: () => createChain(),
  },
}));

vi.mock('../../../db/schema', () => ({
  activeWatchers: { walletId: 'walletId' },
  tradingProfiles: { id: 'id' },
}));

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((_col, _val) => ({})),
}));

import { loadWatchers } from '../configured-watchers';

const CONFIG = { walletId: 'wallet-1', enabledSetupTypes: JSON.stringify(['wallet-setup']) } as AutoTradingConfig;

const watcherRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'watcher-1',
  symbol: 'BTCUSDT',
  interval: '4h',
  marketType: 'FUTURES',
  profileId: null,
  walletId: 'wallet-1',
  ...overrides,
});

describe('loadWatchers', () => {
  beforeEach(() => {
    queryResults = {};
    queryCallIndex = 0;
  });

  it('answers no watchers when the wallet has none', async () => {
    expect(await loadWatchers(CONFIG)).toEqual([]);
  });

  it('uses the setups of the profile, and the ones of the wallet for a watcher without a profile', async () => {
    queryResults['call-0'] = [
      watcherRow({ profileId: 'profile-1' }),
      watcherRow({ id: 'watcher-2', symbol: 'ETHUSDT', interval: '1h', marketType: 'SPOT' }),
    ];
    queryResults['call-1'] = [{ id: 'profile-1', enabledSetupTypes: JSON.stringify(['profile-setup-1', 'profile-setup-2']) }];

    expect(await loadWatchers(CONFIG)).toEqual([
      { symbol: 'BTCUSDT', interval: '4h', marketType: 'FUTURES', setupTypes: ['profile-setup-1', 'profile-setup-2'], profileId: 'profile-1' },
      { symbol: 'ETHUSDT', interval: '1h', marketType: 'SPOT', setupTypes: ['wallet-setup'], profileId: undefined },
    ]);
  });

  it('uses the setups of the wallet when the profile is gone', async () => {
    queryResults['call-0'] = [watcherRow({ profileId: 'profile-missing' })];

    expect((await loadWatchers(CONFIG))[0]?.setupTypes).toEqual(['wallet-setup']);
  });
});
