const LONGEST_INITIALS = 2;

export const accountInitials = (name: string | null | undefined, email: string | undefined): string =>
  ([name?.trim(), email].find(Boolean) ?? '?')
    .split(/\s+/)
    .slice(0, LONGEST_INITIALS)
    .map(([firstLetter = '']) => firstLetter)
    .join('')
    .toUpperCase();
