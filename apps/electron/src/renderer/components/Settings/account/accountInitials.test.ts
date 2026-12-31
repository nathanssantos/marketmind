import { describe, expect, it } from 'vitest';
import { accountInitials } from './accountInitials';

describe('accountInitials', () => {
  it.each([
    ['the first two words of the name', '  jane mary smith ', 'x@y.z', 'JM'],
    ['one letter of a single name', 'jane', 'x@y.z', 'J'],
    ['the email when the name is blank', '   ', 'user@example.com', 'U'],
    ['the email when there is no name', null, 'user@example.com', 'U'],
    ['a question mark when nothing is known', undefined, undefined, '?'],
  ])('uses %s', (_case, name, email, initials) => {
    expect(accountInitials(name, email)).toBe(initials);
  });
});
