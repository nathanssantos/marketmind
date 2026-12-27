import { TRPCClientError } from '@trpc/client';
import { describe, expect, it } from 'vitest';
import { trpcErrorCodeOf } from './trpcErrorCode';

const serverError = (code: string): TRPCClientError<never> =>
  TRPCClientError.from({ error: { message: 'refused', code: -32012, data: { code, httpStatus: 412 } } });

describe('trpcErrorCodeOf', () => {
  it.each(['PRECONDITION_FAILED', 'NOT_FOUND', 'INTERNAL_SERVER_ERROR'])('reads the code %s the server answered with', (code) => {
    expect(trpcErrorCodeOf(serverError(code))).toBe(code);
  });

  it('has no code for a request that never reached the server', () => {
    expect(trpcErrorCodeOf(new TRPCClientError('fetch failed'))).toBeUndefined();
  });

  it.each([new Error('boom'), 'boom', null, undefined, { data: { code: 'PRECONDITION_FAILED' } }])(
    'has no code for something that is not a server answer: %o',
    (notAServerAnswer) => {
      expect(trpcErrorCodeOf(notAServerAnswer)).toBeUndefined();
    },
  );
});
