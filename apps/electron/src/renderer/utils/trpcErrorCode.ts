import type { AppRouter } from '@marketmind/backend';
import { TRPCClientError } from '@trpc/client';

export const trpcErrorCodeOf = (error: unknown): string | undefined =>
  error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.code : undefined;

export const trpcRefusalOf = (error: unknown): string | undefined =>
  error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.refusal : undefined;
