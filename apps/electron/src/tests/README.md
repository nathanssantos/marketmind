# Tests of the desktop app

Vitest with Testing Library. A test file sits next to the file it tests.

| Command (in `apps/electron`) | Runs |
|---|---|
| `pnpm test:unit` | Unit tests in jsdom (`*.test.ts`, `*.test.tsx`) |
| `pnpm test:browser:run` | Tests that need a real browser (`*.browser.test.tsx`) |
| `pnpm test:coverage` | Unit tests with the coverage report |

Screen flows, performance and saved images are in `e2e/`: see [docs/BROWSER_TESTING.md](../../../../docs/BROWSER_TESTING.md).

- `setup.ts` replaces the tRPC client and the preferences store with fakes. A test that needs the real preferences
  calls `vi.unmock` on the store.
- `utils/` and `chartLayerFlags.ts` hold what several tests share.
- jsdom does not compute layout. A claim about position, size or CSS cascade belongs in a browser test.
