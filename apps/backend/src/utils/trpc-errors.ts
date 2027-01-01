import type { ProtectionUpdateReport } from '@marketmind/types';
import { TRPCError } from '@trpc/server';

export const notFound = (resource: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'NOT_FOUND', message: `${resource} not found`, cause });

export const badRequest = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'BAD_REQUEST', message: reason, cause });

export const conflict = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'CONFLICT', message: reason, cause });

export const unauthorized = (reason = 'Unauthorized', cause?: unknown): TRPCError =>
  new TRPCError({ code: 'UNAUTHORIZED', message: reason, cause });

export const forbidden = (reason = 'Forbidden', cause?: unknown): TRPCError =>
  new TRPCError({ code: 'FORBIDDEN', message: reason, cause });

export const preconditionFailed = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'PRECONDITION_FAILED', message: reason, cause });

export const tooManyRequests = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'TOO_MANY_REQUESTS', message: reason, cause });

export const payloadTooLarge = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'PAYLOAD_TOO_LARGE', message: reason, cause });

export const internalServerError = (reason: string, cause?: unknown): TRPCError =>
  new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: reason, cause });

class ProtectionUpdateCause extends Error {
  constructor(readonly report: ProtectionUpdateReport, exchangeFailure: unknown) {
    super('Protection update refused by the exchange', { cause: exchangeFailure });
    this.name = 'ProtectionUpdateCause';
  }
}

export const protectionUpdateRefused = (reason: string, report: ProtectionUpdateReport, exchangeFailure: unknown): TRPCError =>
  internalServerError(reason, new ProtectionUpdateCause(report, exchangeFailure));

export const protectionUpdateOf = (error: TRPCError): ProtectionUpdateReport | undefined =>
  error.cause instanceof ProtectionUpdateCause ? error.cause.report : undefined;

export type Refusal = 'EXCHANGE_KEY_REFUSED' | 'ENTRY_ALREADY_TRIGGERED';

class RefusalCause extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal);
    this.name = 'RefusalCause';
  }
}

export const refused = (refusal: Refusal, reason: string): TRPCError =>
  preconditionFailed(reason, new RefusalCause(refusal));

export const refusalOf = (error: TRPCError): Refusal | undefined =>
  error.cause instanceof RefusalCause ? error.cause.refusal : undefined;
