import { INDICATOR_CATALOG } from './catalog';
import type { IndicatorParamValue, ParamSchema } from './types';

interface CatalogValidationError {
  field: string;
  message: string;
}

export interface SanitizeResult {
  params: Record<string, IndicatorParamValue>;
  errors: CatalogValidationError[];
}

const coerceNumber = (raw: unknown): number | null => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const clampNumber = (value: number, spec: ParamSchema): number => {
  let next = value;
  if (typeof spec.min === 'number' && next < spec.min) next = spec.min;
  if (typeof spec.max === 'number' && next > spec.max) next = spec.max;
  if (spec.type === 'integer') next = Math.round(next);
  return next;
};

interface CoercedParam {
  value: IndicatorParamValue;
  error?: string;
}

const refused = (spec: ParamSchema, expectation: string): CoercedParam => ({
  value: spec.default,
  error: `${spec.key} must be ${expectation}`,
});

const coerceNumeric = (spec: ParamSchema, raw: unknown): CoercedParam => {
  const parsed = coerceNumber(raw);
  return parsed === null ? refused(spec, 'a finite number') : { value: clampNumber(parsed, spec) };
};

const coerceBoolean = (spec: ParamSchema, raw: unknown): CoercedParam => {
  if (typeof raw === 'boolean') return { value: raw };
  return raw === 'true' || raw === 'false' ? { value: raw === 'true' } : refused(spec, 'a boolean');
};

const coerceOption = (spec: ParamSchema, raw: unknown): CoercedParam => {
  const allowed = spec.options?.map(({ value }) => value) ?? [];
  if (allowed.length === 0) return { value: spec.default };
  const match = allowed.find((value) => value === raw);
  return match === undefined ? refused(spec, `one of ${allowed.join(', ')}`) : { value: match };
};

const coerceColor = (spec: ParamSchema, raw: unknown): CoercedParam =>
  typeof raw === 'string' && raw.trim() !== '' ? { value: raw } : refused(spec, 'a color string');

const COERCE_BY_TYPE: Record<ParamSchema['type'], (spec: ParamSchema, raw: unknown) => CoercedParam> = {
  number: coerceNumeric,
  integer: coerceNumeric,
  boolean: coerceBoolean,
  select: coerceOption,
  color: coerceColor,
};

export const sanitizeIndicatorParams = (
  catalogType: string,
  raw: Record<string, unknown> | null | undefined,
): SanitizeResult => {
  const def = INDICATOR_CATALOG[catalogType];
  if (!def) {
    return {
      params: {},
      errors: [{ field: 'catalogType', message: `Unknown indicator type: ${catalogType}` }],
    };
  }
  const input = raw ?? {};
  const params: Record<string, IndicatorParamValue> = {};
  const errors: CatalogValidationError[] = [];
  const knownKeys = new Set<string>();
  for (const spec of def.params) {
    knownKeys.add(spec.key);
    if (input[spec.key] === undefined || input[spec.key] === null) {
      params[spec.key] = spec.default;
      continue;
    }
    const { value, error } = COERCE_BY_TYPE[spec.type](spec, input[spec.key]);
    params[spec.key] = value;
    if (error) errors.push({ field: spec.key, message: error });
  }
  for (const key of Object.keys(input)) {
    if (!knownKeys.has(key)) {
      errors.push({ field: key, message: `Unknown param "${key}" for ${catalogType}` });
    }
  }
  return { params, errors };
};
