import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SETTINGS_TABS, STORE_DISPATCH_ALLOWLIST, STORES } from '../../../../../../packages/agent-kit/src/app/contract';
import { SETTINGS_TABS as APP_SETTINGS_TABS } from '../../components/Settings/constants';

vi.mock('@shared/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/constants')>()),
  IS_E2E_BYPASS_AUTH: true,
}));

type ExposedStore = { getState: () => Record<string, unknown> } | undefined;

const exposedStore = (storeId: string): ExposedStore => (window as unknown as Record<string, ExposedStore>)[`__${storeId}`];

describe('what the agent servers expect from the app', () => {
  beforeAll(async () => {
    const { installE2EBridge } = await import('../../utils/e2eBridge');
    installE2EBridge();
  });

  afterAll(() => {
    for (const storeId of STORES) Reflect.deleteProperty(window, `__${storeId}`);
  });

  it('the agent kit knows exactly the Settings tabs of the app', () => {
    expect([...SETTINGS_TABS].sort()).toEqual([...APP_SETTINGS_TABS].sort());
  });

  it.each(STORES)('the app exposes %s', (storeId) => {
    expect(exposedStore(storeId)).toBeDefined();
  });

  it.each(Object.entries(STORE_DISPATCH_ALLOWLIST))('%s has every action an agent may dispatch', (storeId, actions) => {
    const state = exposedStore(storeId)?.getState() ?? {};
    expect(actions.filter((action) => typeof state[action] !== 'function')).toEqual([]);
  });
});
