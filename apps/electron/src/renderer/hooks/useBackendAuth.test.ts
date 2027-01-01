import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { refetch, sent, results } = vi.hoisted(() => ({
  refetch: vi.fn().mockResolvedValue(undefined),
  sent: vi.fn(),
  results: {} as Record<string, unknown>,
}));

vi.mock('../utils/trpc', () => {
  const senders: Record<string, (input: unknown) => Promise<unknown>> = {};
  const senderOf = (procedure: string) =>
    (senders[procedure] ??= (input) => {
      sent(procedure, input);
      return Promise.resolve(results[procedure] ?? { from: procedure });
    });
  const auth = new Proxy({}, {
    get: (_target, procedure: string) =>
      procedure === 'me'
        ? { useQuery: () => ({ data: { id: 7 }, isLoading: false, refetch }) }
        : { useMutation: () => ({ mutateAsync: senderOf(procedure), isPending: procedure === 'login', error: null }) },
  });
  return { trpc: { auth } };
});

import { useBackendAuth, type BackendAuth } from './useBackendAuth';

interface Request {
  name: string;
  send: (auth: BackendAuth) => Promise<unknown>;
  input: unknown;
}

const THAT_CHANGE_THE_USER: Request[] = [
  { name: 'register', send: (auth) => auth.register('a@b.c', 'secret'), input: { email: 'a@b.c', password: 'secret' } },
  { name: 'verifyEmail', send: (auth) => auth.verifyEmail('token'), input: { token: 'token' } },
  { name: 'verifyTwoFactor', send: (auth) => auth.verifyTwoFactor('7', '123456'), input: { userId: '7', code: '123456', rememberMe: false } },
  { name: 'toggleTwoFactor', send: (auth) => auth.toggleTwoFactor(true), input: { enabled: true } },
  { name: 'updateProfile', send: (auth) => auth.updateProfile({ name: 'Ada' }), input: { name: 'Ada' } },
  { name: 'uploadAvatar', send: (auth) => auth.uploadAvatar('data', 'image/png'), input: { data: 'data', mimeType: 'image/png' } },
  { name: 'deleteAvatar', send: (auth) => auth.deleteAvatar(), input: undefined },
];

const THAT_LEAVE_THE_USER: Request[] = [
  { name: 'requestPasswordReset', send: (auth) => auth.requestPasswordReset('a@b.c'), input: { email: 'a@b.c' } },
  { name: 'resetPassword', send: (auth) => auth.resetPassword('token', 'secret'), input: { token: 'token', password: 'secret' } },
  { name: 'changePassword', send: (auth) => auth.changePassword('old', 'new'), input: { currentPassword: 'old', newPassword: 'new' } },
  { name: 'resendVerificationEmail', send: (auth) => auth.resendVerificationEmail(), input: undefined },
  { name: 'resendTwoFactorCode', send: (auth) => auth.resendTwoFactorCode('7'), input: { userId: '7' } },
];

const run = async ({ send }: Request): Promise<unknown> => {
  const { result } = renderHook(() => useBackendAuth());
  let answer: unknown;
  await act(async () => {
    answer = await send(result.current);
  });
  return answer;
};

describe('useBackendAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete results['login'];
  });

  it.each(THAT_CHANGE_THE_USER)('$name reads the user again and gives the answer back', async (request) => {
    expect(await run(request)).toEqual({ from: request.name });
    expect(sent).toHaveBeenCalledWith(request.name, request.input);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it.each(THAT_LEAVE_THE_USER)('$name does not read the user again', async (request) => {
    expect(await run(request)).toEqual({ from: request.name });
    expect(sent).toHaveBeenCalledWith(request.name, request.input);
    expect(refetch).not.toHaveBeenCalled();
  });

  it.each([
    { requiresTwoFactor: false, reads: 1 },
    { requiresTwoFactor: true, reads: 0 },
  ])('reads the user $reads times after a login with requiresTwoFactor $requiresTwoFactor', async ({ requiresTwoFactor, reads }) => {
    results['login'] = { requiresTwoFactor };
    await run({ name: 'login', send: (auth) => auth.login('a@b.c', 'secret', true), input: undefined });
    expect(sent).toHaveBeenCalledWith('login', { email: 'a@b.c', password: 'secret', rememberMe: true });
    expect(refetch).toHaveBeenCalledTimes(reads);
  });

  it('reads the user again after the logout', async () => {
    await run({ name: 'logout', send: (auth) => auth.logout(), input: undefined });
    expect(sent).toHaveBeenCalledWith('logout', undefined);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('tells who is signed in and what is running', () => {
    const { result } = renderHook(() => useBackendAuth());
    expect(result.current).toMatchObject({ isAuthenticated: true, isLoading: false, isLoggingIn: true, isRegistering: false });
  });

  it('keeps the same functions between renders', () => {
    const { result, rerender } = renderHook(() => useBackendAuth());
    const { verifyEmail, login, updateProfile } = result.current;
    rerender();
    expect(result.current).toMatchObject({ verifyEmail, login, updateProfile });
  });
});
