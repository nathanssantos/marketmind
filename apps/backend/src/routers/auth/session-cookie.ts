import type { FastifyReply } from 'fastify';
import { env } from '../../env';
import { createSession } from '../../services/account/auth';
import type { extractRequestMetadata } from '../../services/security';

interface CookieReply {
  setCookie(name: string, value: string, options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: string;
    expires: Date;
    path: string;
  }): void;
  clearCookie(name: string, options: { path: string }): void;
}

const setSessionCookie = (res: FastifyReply, sessionId: string, expiresAt: Date): void => {
  (res as unknown as CookieReply).setCookie('session', sessionId, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    expires: expiresAt,
    path: '/',
  });
};

export const clearSessionCookie = (res: FastifyReply): void => {
  (res as unknown as CookieReply).clearCookie('session', { path: '/' });
};

interface NewSession {
  userId: string;
  rememberMe: boolean;
  metadata: ReturnType<typeof extractRequestMetadata>;
}

export const openSession = async (res: FastifyReply, { userId, rememberMe, metadata: { ip, userAgent } }: NewSession): Promise<{ sessionId: string; expiresAt: Date }> => {
  const { sessionId, expiresAt } = await createSession(userId, rememberMe, { ip, userAgent });
  setSessionCookie(res, sessionId, expiresAt);
  return { sessionId, expiresAt };
};
