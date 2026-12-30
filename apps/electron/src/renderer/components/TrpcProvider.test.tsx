import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/trpc', async (importOriginal) => importOriginal<typeof import('../utils/trpc')>());

import { trpc } from '../utils/trpc';
import { TrpcProvider } from './TrpcProvider';

const WALLET = { walletId: 'wallet-1' };

const createServer = () => {
  let answerExchange = (): void => undefined;
  const exchange = new Promise<void>((resolve) => { answerExchange = resolve; });
  const requests: Array<{ method: string | undefined; paths: string[] }> = [];
  const fetchFromServer = async (url: string | URL | Request, options?: RequestInit): Promise<Response> => {
    const paths = new URL(String(url)).pathname.split('/').at(-1)!.split(',');
    requests.push({ method: options?.method, paths });
    if (paths.includes('futuresTrading.getOpenAlgoOrders')) await exchange;
    return new Response(JSON.stringify(paths.map((path) => ({ result: { data: [path] } }))));
  };
  return { requests, fetchFromServer, answerExchange: () => answerExchange() };
};

const seen = { executions: undefined as unknown, algoOrders: undefined as unknown, cancelled: undefined as unknown, cancel: (): void => undefined };

const Chart = (): null => {
  seen.algoOrders = trpc.futuresTrading.getOpenAlgoOrders.useQuery(WALLET).data;
  seen.executions = trpc.autoTrading.getActiveExecutions.useQuery(WALLET).data;
  const cancelOrder = trpc.trading.cancelOrder.useMutation();
  seen.cancelled = cancelOrder.data;
  seen.cancel = () => cancelOrder.mutate({ ...WALLET, symbol: 'BTCUSDT', orderId: '1' });
  return null;
};

describe('TrpcProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('answers the reads of the database and the mutations while a read of the exchange is still out', async () => {
    const server = createServer();
    vi.stubGlobal('fetch', server.fetchFromServer);
    render(<TrpcProvider><Chart /></TrpcProvider>);

    await waitFor(() => expect(seen.executions).toEqual(['autoTrading.getActiveExecutions']));
    act(() => seen.cancel());
    await waitFor(() => expect(seen.cancelled).toEqual(['trading.cancelOrder']));
    expect(seen.algoOrders).toBeUndefined();

    act(() => server.answerExchange());
    await waitFor(() => expect(seen.algoOrders).toEqual(['futuresTrading.getOpenAlgoOrders']));
    expect(server.requests.filter(({ method }) => method === 'POST')).toEqual([{ method: 'POST', paths: ['trading.cancelOrder'] }]);
  });
});
