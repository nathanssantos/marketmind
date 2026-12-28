import type { AppRouter } from '@marketmind/backend';
import type { ProtectionUpdateReport } from '@marketmind/types';
import { TRPCClientError } from '@trpc/client';

export const trpcErrorCodeOf = (error: unknown): string | undefined =>
  error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.code : undefined;

export const protectionUpdateOf = (error: unknown): ProtectionUpdateReport | undefined =>
  error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.protectionUpdate : undefined;

export const trpcRefusalOf = (error: unknown): string | undefined =>
  error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.refusal : undefined;
