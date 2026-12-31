import type { AppRouter } from '@marketmind/backend';
import { TIME_MS } from '@marketmind/types';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpBatchLink, splitLink, type TRPCLink } from '@trpc/client';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { BACKEND_TRPC_URL } from '@shared/constants/api';
import { IS_E2E_BYPASS_AUTH } from '@shared/constants';
import { useApiBanStore } from '../store/apiBanStore';
import { isExchangeRead } from '../services/exchangeReads';
import { trpc } from '../utils/trpc';
import { QUERY_CONFIGS } from '../constants/queryPolicies';

declare global {
    interface Window {
        __queryClient?: QueryClient;
    }
}

const DEFAULT_BAN_DURATION_MS = 300_000;
const LONGEST_RETRY_DELAY_MS = 10_000;
const CACHE_VERSION_KEY = 'mm-cache-version';

const RATE_LIMIT_MARKS = ['TOO_MANY_REQUESTS', 'IP banned', '418', '429'];
const MARKS_OF_ERRORS_NOT_WORTH_RETRYING = ['UNAUTHORIZED', 'NOT_FOUND', 'TOO_MANY_REQUESTS', 'IP banned', 'BinanceIpBannedError'];

const hasAnyMark = (message: string, marks: readonly string[]): boolean => marks.some((mark) => message.includes(mark));

const parseBanDuration = (message: string): number => {
    const seconds = /(?<!\d)(\d+)\s*s/i.exec(message)?.[1];
    return seconds ? parseInt(seconds, 10) * TIME_MS.SECOND : DEFAULT_BAN_DURATION_MS;
};

const describeQueryKey = (queryKey: readonly unknown[]): string =>
    queryKey.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join('.');

const reportQueryError = ({ message }: Error, { queryKey }: { queryKey: readonly unknown[] }): void => {
    if (hasAnyMark(message, RATE_LIMIT_MARKS)) useApiBanStore.getState().setBan(Date.now() + parseBanDuration(message));
    console.error(`[QueryCache] ${describeQueryKey(queryKey)} → ${message}`);
};

const createQueryClient = (): QueryClient => new QueryClient({
    queryCache: new QueryCache({ onError: reportQueryError }),
    defaultOptions: {
        queries: {
            staleTime: QUERY_CONFIGS.default.staleTime,
            gcTime: QUERY_CONFIGS.default.gcTime,
            retry: (failureCount, { message }) => !hasAnyMark(message, MARKS_OF_ERRORS_NOT_WORTH_RETRYING) && failureCount < 2,
            retryDelay: (attemptIndex) => Math.min(TIME_MS.SECOND * 2 ** attemptIndex, LONGEST_RETRY_DELAY_MS),
            refetchOnWindowFocus: false,
            refetchIntervalInBackground: false,
            throwOnError: false,
        },
        mutations: {
            retry: false,
            throwOnError: false,
        },
    },
});

const createBatchLink = (): TRPCLink<AppRouter> => httpBatchLink<AppRouter>({
    url: BACKEND_TRPC_URL,
    fetch: (url: RequestInfo | URL, options?: RequestInit) => fetch(url, { ...options, credentials: 'include' }),
});

const clearStaleCache = (client: QueryClient): void => {
    void client.invalidateQueries({ queryKey: ['kline'] });
    client.removeQueries({ queryKey: ['kline'], predicate: () => true });
};

export const TrpcProvider = ({ children }: { children: ReactNode }): ReactElement => {
    const [queryClient] = useState(createQueryClient);

    const [trpcClient] = useState(() =>
        trpc.createClient({
            links: [splitLink({ condition: isExchangeRead, true: createBatchLink(), false: createBatchLink() })],
        })
    );

    useEffect(() => {
        const version = (import.meta.env['VITE_APP_VERSION'] as string | undefined) ?? 'dev';
        if (sessionStorage.getItem(CACHE_VERSION_KEY) !== version) {
            clearStaleCache(queryClient);
            sessionStorage.setItem(CACHE_VERSION_KEY, version);
        }
        if (IS_E2E_BYPASS_AUTH && typeof window !== 'undefined') {
            window.__queryClient = queryClient;
        }
    }, [queryClient]);

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const banExpiresAt = useApiBanStore((s) => s.banExpiresAt);

    useEffect(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        const remaining = banExpiresAt - Date.now();
        if (remaining <= 0) return;
        timerRef.current = setTimeout(() => {
            useApiBanStore.getState().clearBan();
        }, remaining);
        return () => { if (timerRef.current) clearTimeout(timerRef.current); };
    }, [banExpiresAt]);

    return (
        <trpc.Provider client={trpcClient} queryClient={queryClient}>
            <QueryClientProvider client={queryClient}>
                {children}
            </QueryClientProvider>
        </trpc.Provider>
    );
};
