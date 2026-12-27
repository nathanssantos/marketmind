import { SESSION_COOKIE_NAME } from './cookie-config';

const decoded = (value: string): string | null => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

export const readSessionCookie = (cookieHeader: string | undefined): string | null => {
  for (const cookie of (cookieHeader ?? '').split(';')) {
    const nameEnd = cookie.indexOf('=');
    if (nameEnd === -1 || cookie.slice(0, nameEnd).trim() !== SESSION_COOKIE_NAME) continue;
    const session = decoded(cookie.slice(nameEnd + 1).trim());
    return session === '' ? null : session;
  }
  return null;
};
