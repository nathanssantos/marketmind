type TokenKind = 'number' | 'string' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma' | 'dot';

export interface Token {
  kind: TokenKind;
  text: string;
  pos: number;
}

export class PatternParseError extends Error {
  public readonly position: number;
  constructor(message: string, position: number) {
    super(`${message} (at pos ${position})`);
    this.position = position;
    this.name = 'PatternParseError';
  }
}

const PUNCTUATION: Record<string, TokenKind> = { '(': 'lparen', ')': 'rparen', ',': 'comma', '.': 'dot' };

const WHITESPACE = /[ \t\n\r]+/y;
const OPERATOR = /[<>=!]=|[<>=+\-*/]/y;
const QUOTED = /'[^']*'|"[^"]*"/y;
const NUMERAL = /\d[\d.]*/y;
const IDENTIFIER = /[a-z_]\w*/iy;

const matchAt = (pattern: RegExp, source: string, position: number): string | null => {
  pattern.lastIndex = position;
  return pattern.exec(source)?.[0] ?? null;
};

const numeralAt = (source: string, position: number): string | null => {
  const text = matchAt(NUMERAL, source, position);
  if (text !== null && !Number.isFinite(Number(text))) throw new PatternParseError(`Invalid number "${text}"`, position);
  return text;
};

const unexpectedAt = (source: string, position: number): PatternParseError => {
  const character = source.charAt(position);
  if (character === '!') return new PatternParseError("Unexpected '!' (use '!=' for inequality)", position);
  if (character === "'" || character === '"') return new PatternParseError('Unterminated string', position);
  return new PatternParseError(`Unexpected character '${character}'`, position);
};

const tokenAt = (source: string, pos: number): { token: Token; length: number } => {
  const punctuation = PUNCTUATION[source.charAt(pos)];
  if (punctuation) return { token: { kind: punctuation, text: source.charAt(pos), pos }, length: 1 };

  const quoted = matchAt(QUOTED, source, pos);
  if (quoted !== null) return { token: { kind: 'string', text: quoted.slice(1, -1), pos }, length: quoted.length };

  const matches: [TokenKind, string | null][] = [
    ['op', matchAt(OPERATOR, source, pos)],
    ['number', numeralAt(source, pos)],
    ['ident', matchAt(IDENTIFIER, source, pos)],
  ];
  for (const [kind, text] of matches) {
    if (text !== null) return { token: { kind, text, pos }, length: text.length };
  }
  throw unexpectedAt(source, pos);
};

export const tokenize = (source: string): Token[] => {
  const tokens: Token[] = [];
  let position = 0;
  while (position < source.length) {
    const blank = matchAt(WHITESPACE, source, position);
    if (blank !== null) {
      position += blank.length;
      continue;
    }
    const { token, length } = tokenAt(source, position);
    tokens.push(token);
    position += length;
  }
  return tokens;
};
