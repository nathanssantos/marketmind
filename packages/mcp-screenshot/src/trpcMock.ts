import type { BrowserContext } from 'playwright';
import { type Fixture, VISUAL_REVIEW_FIXTURES } from './fixtures.js';

export const installVisualFixtures = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript((entries: Fixture[]) => {
    const TRPC_PREFIX = '/trpc/';
    const answers = new Map<string, unknown>(entries.map(({ path, value }) => [path, value]));
    const klinesBySeries = (answers.get('_klineMap') ?? {}) as Record<string, unknown>;

    const urlOf = (input: RequestInfo | URL): URL => {
      const address = input instanceof Request ? input.url : input;
      return new URL(address, window.location.origin);
    };

    const inputsOf = (url: URL, init?: RequestInit): Record<string, unknown> => {
      const body = typeof init?.body === 'string' ? init.body : null;
      try {
        return JSON.parse(body ?? url.searchParams.get('input') ?? '{}') as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    const unwrap = (value: unknown): unknown => (value && typeof value === 'object' && 'json' in value ? value.json : value);

    const answerTo = (path: string, input: unknown): unknown => {
      if (path !== 'kline.list' || !input) return answers.get(path) ?? null;
      const { symbol, interval } = input as { symbol: string; interval: string };
      return klinesBySeries[`${symbol}:${interval}`] ?? [];
    };

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = urlOf(input);
      const [, procedures] = url.pathname.split(TRPC_PREFIX);
      if (procedures === undefined) return originalFetch(input, init);
      const inputs = inputsOf(url, init);
      const body = procedures.split(',').map((path, index) => ({ result: { data: answerTo(path, unwrap(inputs[String(index)])) } }));
      return Promise.resolve(Response.json(body));
    };
  }, VISUAL_REVIEW_FIXTURES);
};
