import { describe, expect, it } from 'vitest';
import { readSessionCookie } from '../../utils/session-cookie';

describe('readSessionCookie', () => {
  it.each([
    ['the session after another cookie', 'theme=dark; session=abc-_123', 'abc-_123'],
    ['an encoded value', 'session=a%3Db%2Fc', 'a=b/c'],
    ['everything after the first equals sign', 'session=a=b==', 'a=b=='],
    ['no session in a cookie whose name only ends like it', 'other-session=abc', null],
    ['no session in a value that cannot be decoded', 'session=%E0%A4%A', null],
    ['no session in an empty value', 'session=', null],
    ['no session without a header', undefined, null],
  ])('reads %s', (_, header, session) => {
    expect(readSessionCookie(header)).toBe(session);
  });
});
