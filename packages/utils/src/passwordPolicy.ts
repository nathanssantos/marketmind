const MIN_LENGTH = 10;
const STRONGEST_LENGTH = 14;

export type PasswordIssue =
  | 'tooShort'
  | 'noUppercase'
  | 'noLowercase'
  | 'noDigit'
  | 'noSymbol'
  | 'common';

export interface PasswordValidationResult {
  valid: boolean;
  issues: PasswordIssue[];
}

const COMMON_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'qwerty',
  'qwerty123',
  'qwertyuiop',
  'admin',
  'admin123',
  'letmein',
  'welcome',
  'welcome1',
  'welcome123',
  'iloveyou',
  'abc123',
  'abcd1234',
  'Password1',
  'Password123',
  'Passw0rd',
  'monkey',
  'dragon',
  'football',
  'sunshine',
  'master',
  'superman',
  'batman',
  'trustno1',
  'changeme',
]);

interface Requirement {
  issue: PasswordIssue;
  isMet: (input: string) => boolean;
}

const REQUIREMENTS: Requirement[] = [
  { issue: 'tooShort', isMet: (input) => input.length >= MIN_LENGTH },
  { issue: 'noUppercase', isMet: (input) => /[A-Z]/.test(input) },
  { issue: 'noLowercase', isMet: (input) => /[a-z]/.test(input) },
  { issue: 'noDigit', isMet: (input) => /\d/.test(input) },
  { issue: 'noSymbol', isMet: (input) => /[^a-zA-Z0-9]/.test(input) },
];

export const validatePassword = (input: string): PasswordValidationResult => {
  const issues = REQUIREMENTS.filter(({ isMet }) => !isMet(input)).map(({ issue }) => issue);
  if (COMMON_PASSWORDS.has(input.toLowerCase())) issues.push('common');
  return { valid: issues.length === 0, issues };
};

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  satisfied: number;
  total: number;
}

const scoreOf = (missing: number, length: number): PasswordStrength['score'] => {
  if (missing === 0) return length >= STRONGEST_LENGTH ? 4 : 3;
  if (missing === 1) return 2;
  return missing === 2 ? 1 : 0;
};

export const passwordStrength = (input: string): PasswordStrength => {
  const total = REQUIREMENTS.length;
  const satisfied = REQUIREMENTS.filter(({ isMet }) => isMet(input)).length;
  return { score: scoreOf(total - satisfied, input.length), satisfied, total };
};
