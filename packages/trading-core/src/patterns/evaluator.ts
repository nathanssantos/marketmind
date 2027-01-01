import type { ArithmeticOp, ComparisonOp, Expr } from './parser';
import { PRIMITIVE_FNS } from './primitives';
import type { PatternBarWindow, PatternParams } from './types';

type Value = number | string | boolean;
type BinaryExpr = Extract<Expr, { type: 'binary' }>;

interface Scope {
  bars: PatternBarWindow;
  params: PatternParams;
}

const finiteOrNaN = (value: Value | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? value : NaN);

const isTruthy = (value: Value): boolean => value === true || (finiteOrNaN(value) || 0) !== 0;

const isSame = (left: Value, right: Value): boolean => typeof left === typeof right && typeof left !== 'boolean' && left === right;

const ARITHMETIC: Record<ArithmeticOp, (left: number, right: number) => number> = {
  '+': (left, right) => left + right,
  '-': (left, right) => left - right,
  '*': (left, right) => left * right,
  '/': (left, right) => (right === 0 ? NaN : left / right),
};

const COMPARE: Record<ComparisonOp, (left: Value, right: Value) => boolean> = {
  '=': isSame,
  '!=': (left, right) => !isSame(left, right),
  '<': (left, right) => finiteOrNaN(left) < finiteOrNaN(right),
  '<=': (left, right) => finiteOrNaN(left) <= finiteOrNaN(right),
  '>': (left, right) => finiteOrNaN(left) > finiteOrNaN(right),
  '>=': (left, right) => finiteOrNaN(left) >= finiteOrNaN(right),
};

const isArithmetic = (op: BinaryExpr['op']): op is ArithmeticOp => Object.hasOwn(ARITHMETIC, op);

const valueOfBinary = ({ op, left, right }: BinaryExpr, scope: Scope): Value => {
  if (op === 'and') return isTruthy(valueOf(left, scope)) && isTruthy(valueOf(right, scope));
  if (op === 'or') return isTruthy(valueOf(left, scope)) || isTruthy(valueOf(right, scope));
  const operands = [valueOf(left, scope), valueOf(right, scope)] as const;
  if (isArithmetic(op)) return ARITHMETIC[op](finiteOrNaN(operands[0]), finiteOrNaN(operands[1]));
  return COMPARE[op](...operands);
};

const valueOfCall = ({ fn, args }: Extract<Expr, { type: 'call' }>, { bars }: Scope): Value => {
  const [argument] = args;
  if (args.length !== 1 || argument?.type !== 'bar') return NaN;
  const bar = bars[argument.index];
  return bar ? PRIMITIVE_FNS[fn](bar) : NaN;
};

const valueOfUnary = ({ op, arg }: Extract<Expr, { type: 'unary' }>, scope: Scope): Value => {
  const value = valueOf(arg, scope);
  if (op === 'not') return !isTruthy(value);
  return typeof value === 'number' ? -value : NaN;
};

const valueOf = (node: Expr, scope: Scope): Value => {
  switch (node.type) {
    case 'number':
    case 'string':
      return node.value;
    case 'bar':
      return NaN;
    case 'param':
      return finiteOrNaN(scope.params[node.key]);
    case 'call':
      return valueOfCall(node, scope);
    case 'unary':
      return valueOfUnary(node, scope);
    case 'binary':
      return valueOfBinary(node, scope);
  }
};

export const evaluatePatternExpression = (ast: Expr, bars: PatternBarWindow, params: PatternParams): boolean =>
  isTruthy(valueOf(ast, { bars, params }));
