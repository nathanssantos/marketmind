import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());

import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesProvider';
import { trpc } from '@renderer/utils/trpc';
import { useBackendFuturesTrading } from '../useBackendFuturesTrading';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];

describe('useBackendFuturesTrading', () => {
  it('does not read the positions of the exchange to offer its actions', async () => {
    const reads: string[] = [];
    const backend: BackendLink = () => ({ op }) =>
      observable((observer) => {
        reads.push(op.path);
        observer.next({ result: { type: 'data', data: [] } });
        observer.complete();
      });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
      <trpc.Provider client={trpc.createClient({ links: [backend] })} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <OptimisticOrderOverridesProvider>{children}</OptimisticOrderOverridesProvider>
        </QueryClientProvider>
      </trpc.Provider>
    );

    renderHook(() => useBackendFuturesTrading('wallet-1'), { wrapper });

    await waitFor(() => expect(reads.length).toBeGreaterThan(0));
    expect(reads).toEqual(['futuresTrading.getOpenOrders']);
  });
});
