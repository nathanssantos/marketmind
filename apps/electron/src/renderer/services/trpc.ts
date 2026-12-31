import type { AppRouter } from '@marketmind/backend';
import { createTRPCClient, httpBatchLink } from '@trpc/client';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { BACKEND_TRPC_URL } from '@shared/constants/api';

export const trpc = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: BACKEND_TRPC_URL,
      fetch: (url: RequestInfo | URL, options?: RequestInit) => {
        return fetch(url, {
          ...options,
          credentials: 'include',
        });
      },
    }),
  ],
});

export type RouterInputs = inferRouterInputs<AppRouter>;
export type RouterOutputs = inferRouterOutputs<AppRouter>;

export type SendMutation<
  Router extends keyof RouterInputs,
  Procedure extends keyof RouterInputs[Router] & keyof RouterOutputs[Router],
> = (input: RouterInputs[Router][Procedure]) => Promise<RouterOutputs[Router][Procedure]>;

export interface MutationHandle<
  Router extends keyof RouterInputs,
  Procedure extends keyof RouterInputs[Router] & keyof RouterOutputs[Router],
> {
  mutate: (
    input: RouterInputs[Router][Procedure],
    options?: { onSuccess?: () => void; onSettled?: () => void },
  ) => void;
  mutateAsync: SendMutation<Router, Procedure>;
  isPending: boolean;
}

export interface QueryHandle<
  Router extends keyof RouterOutputs,
  Procedure extends keyof RouterOutputs[Router],
> {
  data: RouterOutputs[Router][Procedure] | undefined;
  isLoading: boolean;
}
