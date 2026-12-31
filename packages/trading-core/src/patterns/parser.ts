import { PRIMITIVE_FNS, type PrimitiveFnName } from './primitives';
import { PatternParseError, tokenize, type Token } from './tokenizer';

export { PatternParseError } from './tokenizer';

const COMPARISONS = ['=', '!=', '<', '<=', '>', '>='] as const;
const SUMS = ['+', '-'] as const;
const PRODUCTS = ['*', '/'] as const;

export type ComparisonOp = (typeof COMPARISONS)[number];
export type ArithmeticOp = (typeof SUMS)[number] | (typeof PRODUCTS)[number];
export type LogicalOp = 'and' | 'or';

export type Expr =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'bar'; index: number }
  | { type: 'param'; key: string }
  | { type: 'call'; fn: PrimitiveFnName; args: Expr[] }
  | { type: 'unary'; op: 'neg' | 'not'; arg: Expr }
  | { type: 'binary'; op: ArithmeticOp | ComparisonOp | LogicalOp; left: Expr; right: Expr };

const DIRECTIONS = new Set(['up', 'down', 'flat']);
const LOGICAL_WORDS = new Set(['and', 'or', 'not']);

const isPrimitive = (name: string): name is PrimitiveFnName => Object.hasOwn(PRIMITIVE_FNS, name);

class Parser {
  private position = 0;

  constructor(private readonly tokens: Token[], private readonly source: string) {}

  parse(): Expr {
    const expression = this.parseOr();
    const leftover = this.current();
    if (leftover) throw new PatternParseError(`Unexpected token "${leftover.text}"`, leftover.pos);
    return expression;
  }

  private current(): Token | undefined {
    return this.tokens[this.position];
  }

  private take(kind: Token['kind'], text?: string): Token | null {
    const token = this.current();
    if (token?.kind !== kind || (text !== undefined && token.text !== text)) return null;
    this.position += 1;
    return token;
  }

  private takeOperator<Op extends string>(operators: readonly Op[]): Op | undefined {
    const token = this.current();
    const operator = token?.kind === 'op' ? operators.find((candidate) => candidate === token.text) : undefined;
    if (operator !== undefined) this.position += 1;
    return operator;
  }

  private expect(kind: Token['kind']): Token {
    const taken = this.take(kind);
    if (taken) return taken;
    const token = this.current();
    const found = token ? `"${token.text}"` : 'end of expression';
    throw new PatternParseError(`Expected ${kind}, got ${found}`, token?.pos ?? this.source.length);
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.take('ident', 'or')) left = { type: 'binary', op: 'or', left, right: this.parseAnd() };
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseNot();
    while (this.take('ident', 'and')) left = { type: 'binary', op: 'and', left, right: this.parseNot() };
    return left;
  }

  private parseNot(): Expr {
    if (this.take('ident', 'not')) return { type: 'unary', op: 'not', arg: this.parseNot() };
    return this.parseComparison();
  }

  private parseComparison(): Expr {
    const left = this.parseSum();
    const op = this.takeOperator(COMPARISONS);
    return op ? { type: 'binary', op, left, right: this.parseSum() } : left;
  }

  private parseSum(): Expr {
    return this.parseLeftAssociative(SUMS, () => this.parseProduct());
  }

  private parseProduct(): Expr {
    return this.parseLeftAssociative(PRODUCTS, () => this.parseNegation());
  }

  private parseLeftAssociative(operators: readonly ArithmeticOp[], parseOperand: () => Expr): Expr {
    let left = parseOperand();
    for (let op = this.takeOperator(operators); op; op = this.takeOperator(operators)) {
      left = { type: 'binary', op, left, right: parseOperand() };
    }
    return left;
  }

  private parseNegation(): Expr {
    if (this.take('op', '-')) return { type: 'unary', op: 'neg', arg: this.parseNegation() };
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const number = this.take('number');
    if (number) return { type: 'number', value: Number(number.text) };

    const text = this.take('string');
    if (text) return { type: 'string', value: text.text };

    if (this.take('lparen')) {
      const inner = this.parseOr();
      this.expect('rparen');
      return inner;
    }

    const word = this.take('ident');
    if (word) return this.parseWord(word);

    const token = this.current();
    if (!token) throw new PatternParseError('Unexpected end of expression', this.source.length);
    throw new PatternParseError(`Unexpected token "${token.text}"`, token.pos);
  }

  private parseWord({ text, pos }: Token): Expr {
    if (DIRECTIONS.has(text)) return { type: 'string', value: text };
    if (/^b\d+$/.test(text)) return { type: 'bar', index: Number(text.slice(1)) };
    if (text === 'params') {
      this.expect('dot');
      return { type: 'param', key: this.expect('ident').text };
    }
    if (this.take('lparen')) {
      if (!isPrimitive(text)) throw new PatternParseError(`Unknown function "${text}"`, pos);
      return { type: 'call', fn: text, args: this.parseArguments() };
    }
    if (LOGICAL_WORDS.has(text)) throw new PatternParseError(`Reserved word "${text}" cannot be used as a value here`, pos);
    throw new PatternParseError(`Unknown identifier "${text}" — must be a primitive function, b<index>, or params.<key>`, pos);
  }

  private parseArguments(): Expr[] {
    if (this.take('rparen')) return [];
    const args = [this.parseOr()];
    while (this.take('comma')) args.push(this.parseOr());
    this.expect('rparen');
    return args;
  }
}

export const parsePatternExpression = (source: string): Expr => {
  const tokens = tokenize(source);
  if (tokens.length === 0) throw new PatternParseError('Empty expression', 0);
  return new Parser(tokens, source).parse();
};
