import type { BrowserContext, Page, Route } from '@playwright/test';
import type { RouterOutputs } from '../../src/renderer/services/trpc';
import { toRawKline, type TestKline } from './klineFixtures';

type TrpcResolver = (input: unknown) => unknown;
type RoutePath = {
  [Router in keyof RouterOutputs & string]: `${Router}.${keyof RouterOutputs[Router] & string}`
}[keyof RouterOutputs & string];
export type TrpcResolverMap = Partial<Record<RoutePath, unknown>>;

export interface TrpcMockOptions {
  klines?: TestKline[];
  overrides?: TrpcResolverMap;
}

const DEFAULT_RESPONSES: TrpcResolverMap = {
  'auth.me': () => ({
    id: 'e2e-user',
    email: 'e2e@test.local',
    name: 'E2E Test User',
    emailVerified: true,
    twoFactorEnabled: false,
    avatarColor: null,
    hasAvatar: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  }),
  'auth.getAvatar': () => null,
  'auth.listSessions': () => [
    {
      id: 'session_current',
      createdAt: '2026-04-20T10:00:00.000Z',
      expiresAt: '2026-05-20T10:00:00.000Z',
      userAgent: 'Chrome on macOS',
      ip: '192.168.1.10',
      isCurrent: true,
    },
  ],
  'auth.changePassword': () => ({ success: true }),
  'auth.uploadAvatar': () => ({ success: true }),
  'auth.deleteAvatar': () => ({ success: true }),
  'auth.updateProfile': () => ({ success: true }),
  'auth.revokeSession': () => ({ success: true }),
  'auth.revokeAllOtherSessions': () => ({ success: true }),
  'auth.resendVerificationEmail': () => ({ success: true }),
  'auth.toggleTwoFactor': () => ({ success: true, enabled: true }),
  'wallet.list': () => [],
  'trading.getOrders': () => [],
  'trading.getPositions': () => [],
  'trading.getTradeExecutions': () => [],
  'futuresTrading.getOpenOrders': () => [],
  'futuresTrading.getOpenAlgoOrders': () => [],
  'futuresTrading.getOpenDbOrderIds': () => [],
  'autoTrading.getConfig': () => null,
  'autoTrading.getActiveExecutions': () => [],
  'autoTrading.getExecutionHistory': () => [],
  'autoTrading.getRecentLogs': () => [],
  'autoTrading.getWatcherStatus': () => [],
  'ticker.getDailyBatch': () => [],
  'customSymbol.list': () => [],
  'userIndicators.list': () => [],
  'signalSuggestions.list': () => [],
  'preferences.getByCategory': () => [],
  'preferences.getAll': () => [],
  'layout.get': () => null,
  'screener.getPresets': () => [],
  'screener.getSavedScreeners': () => [],
  'heatmap.getAlwaysCollectSymbols': () => [],
};

const resolveValue = (resolverMap: TrpcResolverMap, path: string, input: unknown): unknown => {
  const resolver = resolverMap[path as RoutePath];
  if (resolver === undefined) return null;
  if (typeof resolver === 'function') return (resolver as TrpcResolver)(input);
  return resolver;
};

const unwrapJson = (value: unknown): unknown => {
  if (value && typeof value === 'object' && 'json' in (value as Record<string, unknown>)) {
    return (value as { json: unknown }).json;
  }
  return value;
};

const parseBatchInput = (raw: string | null): Record<string, unknown> => {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const buildBatchResponse = async (
  paths: string[],
  inputs: Record<string, unknown>,
  resolverMap: TrpcResolverMap,
): Promise<Array<{ result: { data: unknown } }>> =>
  Promise.all(
    paths.map(async (path, i) => {
      const input = unwrapJson(inputs[String(i)]);
      const data = await resolveValue(resolverMap, path, input);
      return { result: { data } };
    }),
  );

const makeKlineListResolver = (rawKlines: ReturnType<typeof toRawKline>[]): TrpcResolver =>
  (input: unknown) => {
    const limit = (input as { limit?: number } | undefined)?.limit;
    return typeof limit === 'number' ? rawKlines.slice(-limit) : rawKlines;
  };

const composeResolverMap = (options: TrpcMockOptions = {}): TrpcResolverMap => {
  const klines = options.klines ?? [];
  const rawKlines = klines.map(toRawKline);
  return {
    ...DEFAULT_RESPONSES,
    'kline.list': makeKlineListResolver(rawKlines),
    'kline.getCooldowns': () => [],
    'kline.getMaintenanceStatus': () => [],
    'kline.getDbSize': () => ({ bytes: 0 }),
    ...(options.overrides ?? {}),
  };
};

const splitResolvers = (resolverMap: TrpcResolverMap): { functions: Array<[string, TrpcResolver]>; values: Array<[string, unknown]> } => {
  const entries = Object.entries(resolverMap).filter(([path]) => path !== 'kline.list');
  return {
    functions: entries.filter((entry): entry is [string, TrpcResolver] => typeof entry[1] === 'function'),
    values: entries.filter(([, resolver]) => typeof resolver !== 'function'),
  };
};

const functionsScript = (functions: Array<[string, TrpcResolver]>): string => {
  const sources = functions.map(([, resolver]) => `(${resolver.toString()})`);
  return `window.__mmTrpcFunctions = [${sources.join(',')}];`;
};

export const installTrpcMock = async (page: Page, options: TrpcMockOptions = {}): Promise<void> => {
  const resolverMap = composeResolverMap(options);

  await page.exposeFunction('__mmTrpcHitCount', () => 0);

  await page.addInitScript(() => {
    const counters = new Map<string, number>();
    (window as unknown as { __mmTrpcCounters: Map<string, number> }).__mmTrpcCounters = counters;
    (window as unknown as { __mmTrpcHits: (path: string) => number }).__mmTrpcHits = (path: string) =>
      counters.get(path) ?? 0;
  });

  await page.route('**/trpc/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathPart = url.pathname.replace(/^.*\/trpc\//, '');
    const paths = pathPart.split(',');

    let inputs: Record<string, unknown>;
    if (request.method() === 'GET') {
      inputs = parseBatchInput(url.searchParams.get('input'));
    } else {
      try {
        inputs = (request.postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        inputs = {};
      }
    }

    await page.evaluate((pathsToCount: string[]) => {
      const counters = (window as unknown as { __mmTrpcCounters: Map<string, number> }).__mmTrpcCounters;
      if (!counters) return;
      for (const path of pathsToCount) {
        counters.set(path, (counters.get(path) ?? 0) + 1);
      }
    }, paths).catch(() => { });

    const body = await buildBatchResponse(paths, inputs, resolverMap);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
};

export const getTrpcHitCount = (page: Page, path: string): Promise<number> =>
  page.evaluate((p: string) => {
    const reader = (window as unknown as { __mmTrpcHits?: (path: string) => number }).__mmTrpcHits;
    return reader ? reader(p) : 0;
  }, path);

export const installTrpcMockOnContext = async (
  context: BrowserContext,
  options: TrpcMockOptions = {},
): Promise<void> => {
  const { functions, values } = splitResolvers(composeResolverMap(options));
  const klines = (options.klines ?? []).map(toRawKline);
  await context.addInitScript({ content: functionsScript(functions) });
  await context.addInitScript(({ functionPaths, fixedValues, rawKlines }) => {
    const pageFunctions = (window as unknown as { __mmTrpcFunctions: Array<(input: unknown) => unknown> }).__mmTrpcFunctions;
    const resolvers = new Map<string, (input: unknown) => unknown>([
      ...fixedValues.map(([path, value]): [string, () => unknown] => [path, () => value]),
      ...functionPaths.map((path, index): [string, (input: unknown) => unknown] => [path, pageFunctions[index] ?? (() => null)]),
      ['kline.list', (input) => {
        const limit = (input as { limit?: number } | undefined)?.limit;
        return typeof limit === 'number' ? rawKlines.slice(-limit) : rawKlines;
      }],
    ]);

    const counters = new Map<string, number>();
    (window as unknown as { __mmTrpcCounters: Map<string, number> }).__mmTrpcCounters = counters;
    (window as unknown as { __mmTrpcHits: (path: string) => number }).__mmTrpcHits = (path: string) =>
      counters.get(path) ?? 0;

    const unwrap = (value: unknown): unknown =>
      value && typeof value === 'object' && 'json' in (value as Record<string, unknown>)
        ? (value as { json: unknown }).json
        : value;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl = input instanceof Request ? input.url : input.toString();
      if (!rawUrl.includes('/trpc/')) {
        return originalFetch(input, init);
      }
      const url = new URL(rawUrl, window.location.origin);
      const pathPart = url.pathname.replace(/^.*\/trpc\//, '');
      const paths = pathPart.split(',');

      let inputs: Record<string, unknown> = {};
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET') {
        const raw = url.searchParams.get('input');
        if (raw) {
          try { inputs = JSON.parse(raw) as Record<string, unknown>; }
          catch { inputs = {}; }
        }
      } else if (init?.body) {
        try { inputs = JSON.parse(String(init.body)) as Record<string, unknown>; }
        catch { inputs = {}; }
      }

      for (const p of paths) counters.set(p, (counters.get(p) ?? 0) + 1);

      const body = paths.map((path, i) => {
        const resolver = resolvers.get(path);
        const inputValue = unwrap(inputs[String(i)]);
        const data = resolver ? resolver(inputValue) : null;
        return { result: { data } };
      });

      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
  }, { functionPaths: functions.map(([path]) => path), fixedValues: values, rawKlines: klines });
};
