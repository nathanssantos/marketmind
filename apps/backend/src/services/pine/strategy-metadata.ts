import type { PineStrategyMetadata } from './types';

export const PINE_EXTENSION = '.pine';

const METADATA_LINE = /^\/\/\s*@([\w-]+)\s(.+)$/;
const PARAMETER_LINE = /^\/\/\s*@param\s+(\w+)\s(.+)$/;
const INTEGER_INPUT = /\b(\w+)\s*=\s*input\.int\(\s*(\d+)/g;
const DECIMAL_INPUT = /\b(\w+)\s*=\s*input\.float\(\s*([\d.]+)/g;
const REQUESTED_TIMEFRAME = /request\.security\s*\([^,]+,\s*['"]([^'"]+)['"]/g;

type Fields = Partial<Omit<PineStrategyMetadata, 'filters' | 'parameters'>>;
type Filters = PineStrategyMetadata['filters'];
type Parameters = Map<string, PineStrategyMetadata['parameters'][string]>;
type FieldReader = (value: string) => Fields;

const itemsOf = (list: string): string[] => list.split(',').map((item) => item.trim());

const timeframesOf = (list: string): string[] => itemsOf(list).filter((timeframe) => timeframe.length > 0);

const readRequiredTimeframes: FieldReader = (value) => ({ requiresTimeframes: timeframesOf(value) });

const FIELD_READERS = new Map<string, FieldReader>(Object.entries({
  id: (id) => ({ id }),
  name: (name) => ({ name }),
  version: (version) => ({ version }),
  description: (description) => ({ description }),
  author: (author) => ({ author }),
  tags: (tags) => ({ tags: itemsOf(tags) }),
  status: (status) => ({ status }),
  enabled: (enabled) => ({ enabled: enabled === 'true' }),
  'requires-tf': readRequiredTimeframes,
  requiresTf: readRequiredTimeframes,
  timeframes: (timeframes) => ({ testedTimeframes: timeframesOf(timeframes) }),
} satisfies Record<string, FieldReader>));

const FILTER_NAMES = ['strategyType', 'momentumType', 'volumeType'] as const satisfies readonly (keyof Filters)[];

const headerLinesOf = (source: string): string[] => {
  const lines = source.split('\n');
  const isCode = (line: string): boolean => !line.startsWith('//') && line.trim().length > 0;
  const firstCodeLine = lines.findIndex(isCode);
  return (firstCodeLine === -1 ? lines : lines.slice(0, firstCodeLine)).filter((line) => line.startsWith('//'));
};

const readHeader = (source: string): { fields: Fields; filters: Filters; parameters: Parameters } => {
  const fields: Fields = {};
  const filters: Filters = {};
  const parameters: Parameters = new Map();

  for (const line of headerLinesOf(source)) {
    const [, key = '', rawValue = ''] = METADATA_LINE.exec(line) ?? [];
    const value = rawValue.trim();
    Object.assign(fields, FIELD_READERS.get(key)?.(value));
    const filterName = FILTER_NAMES.find((name) => name === key);
    if (filterName) filters[filterName] = value;

    const [, parameter, description = ''] = PARAMETER_LINE.exec(line) ?? [];
    if (parameter) parameters.set(parameter, { default: 0, description: description.trim() });
  }

  return { fields, filters, parameters };
};

const inputDefaultsOf = (source: string): [string, number][] =>
  [INTEGER_INPUT, DECIMAL_INPUT].flatMap((input) =>
    Array.from(source.matchAll(input), ([, name = '', value = '']): [string, number] => [name, Number.parseFloat(value)]));

const requestedTimeframesOf = (source: string): Set<string> =>
  new Set(Array.from(source.matchAll(REQUESTED_TIMEFRAME), ([, timeframe = '']) => timeframe));

const warnAboutUndeclaredTimeframes = (source: string, strategy: string, declared: string[]): void => {
  for (const timeframe of requestedTimeframesOf(source)) {
    if (declared.includes(timeframe)) continue;
    process.stderr.write(
      `[PineStrategyLoader] ${strategy}: strategy calls request.security('${timeframe}', ...) `
      + `but does NOT declare '@requires-tf ${timeframe}'. Backtest + live runtime will fail with `
      + `"no klines registered" unless this is fixed.\n`,
    );
  }
};

export const parseMetadata = (source: string, filePath: string): PineStrategyMetadata => {
  const { fields, filters, parameters } = readHeader(source);
  for (const [name, value] of inputDefaultsOf(source)) parameters.set(name, { ...parameters.get(name), default: value });

  const fileName = filePath.slice(filePath.lastIndexOf('/') + 1).replace(PINE_EXTENSION, '');
  const metadata: PineStrategyMetadata = {
    id: fileName,
    name: fileName,
    version: '1.0.0',
    description: '',
    author: 'MarketMind',
    tags: [],
    status: 'active',
    enabled: true,
    requiresTimeframes: [],
    testedTimeframes: [],
    ...fields,
    filters,
    parameters: Object.fromEntries(parameters),
  };
  warnAboutUndeclaredTimeframes(source, fileName, metadata.requiresTimeframes);
  return metadata;
};
