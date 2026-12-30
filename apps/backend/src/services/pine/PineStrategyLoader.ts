import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PineStrategy, PineStrategyMetadata } from './types';

export const PINE_EXTENSION = '.pine';
// Allow hyphens in metadata keys (`@requires-tf`, etc.). Previously
// `\w+` matched only word chars, so hyphenated tags silently failed to parse.
const METADATA_REGEX = /^\/\/\s*@([\w-]+)\s+(.+)$/;
const PARAM_REGEX = /^\/\/\s*@param\s+(\w+)\s+(.+)$/;
const INPUT_INT_REGEX = /(\w+)\s*=\s*input\.int\(\s*(\d+)/g;
const INPUT_FLOAT_REGEX = /(\w+)\s*=\s*input\.float\(\s*([\d.]+)/g;

const parseTimeframeList = (value: string): string[] =>
  value
    .split(',')
    .map((timeframe) => timeframe.trim())
    .filter((timeframe) => timeframe.length > 0);

const parseMetadataLine = (
  line: string,
  metadata: Partial<PineStrategyMetadata>
): void => {
  const match = line.match(METADATA_REGEX);
  if (!match) return;

  const [, key, value] = match;
  const v = value!.trim();
  switch (key) {
    case 'id':
      metadata.id = v;
      break;
    case 'name':
      metadata.name = v;
      break;
    case 'version':
      metadata.version = v;
      break;
    case 'description':
      metadata.description = v;
      break;
    case 'author':
      metadata.author = v;
      break;
    case 'tags':
      metadata.tags = v.split(',').map((t) => t.trim());
      break;
    case 'status':
      metadata.status = v;
      break;
    case 'enabled':
      metadata.enabled = v === 'true';
      break;
    case 'strategyType':
      metadata.filters ??= {};
      metadata.filters.strategyType = v;
      break;
    case 'momentumType':
      metadata.filters ??= {};
      metadata.filters.momentumType = v;
      break;
    case 'volumeType':
      metadata.filters ??= {};
      metadata.filters.volumeType = v;
      break;
    case 'requires-tf':
    case 'requiresTf':
      metadata.requiresTimeframes = parseTimeframeList(v);
      break;
    case 'timeframes':
      metadata.testedTimeframes = parseTimeframeList(v);
      break;
    default:
      // Unknown metadata key — ignore silently for forward compatibility
      break;
  }
};

const extractInputDefaults = (source: string): Record<string, number> => {
  const defaults: Record<string, number> = {};

  for (const match of source.matchAll(INPUT_INT_REGEX)) {
    defaults[match[1]!] = parseInt(match[2]!, 10);
  }
  for (const match of source.matchAll(INPUT_FLOAT_REGEX)) {
    defaults[match[1]!] = parseFloat(match[2]!);
  }

  return defaults;
};

export const parseMetadata = (
  source: string,
  filePath: string
): PineStrategyMetadata => {
  const lines = source.split('\n');
  const metadata: Partial<PineStrategyMetadata> = {
    tags: [],
    parameters: {},
    filters: {},
  };

  for (const line of lines) {
    if (!line.startsWith('//')) {
      if (line.trim().length > 0 && !line.startsWith('//@version')) break;
      continue;
    }

    parseMetadataLine(line, metadata);

    const paramMatch = line.match(PARAM_REGEX);
    if (paramMatch) {
      const [, name, desc] = paramMatch;
      metadata.parameters![name!] = {
        default: 0,
        description: desc!.trim(),
      };
    }
  }

  const inputDefaults = extractInputDefaults(source);
  for (const [name, defaultValue] of Object.entries(inputDefaults)) {
    if (metadata.parameters![name]) {
      metadata.parameters![name].default = defaultValue;
    } else {
      metadata.parameters![name] = { default: defaultValue };
    }
  }

  const fileBasename = filePath
    .split('/')
    .pop()!
    .replace(PINE_EXTENSION, '');

  // Detect `request.security(..., 'TF', ...)` calls and union with the
  // declared `@requires-tf` set. The metadata header is authoritative —
  // we surface a warning to stderr if the source uses request.security
  // for a timeframe that wasn't declared, since that means the runtime
  // will fail with "no klines registered" when the strategy runs.
  const declaredTimeframes = metadata.requiresTimeframes ?? [];
  const detectedTimeframes = extractRequestedTimeframes(source);
  for (const detected of detectedTimeframes) {
    if (!declaredTimeframes.includes(detected)) {
      process.stderr.write(
        `[PineStrategyLoader] ${fileBasename}: strategy calls request.security('${detected}', ...) `
        + `but does NOT declare '@requires-tf ${detected}'. Backtest + live runtime will fail with `
        + `"no klines registered" unless this is fixed.\n`,
      );
    }
  }

  return {
    id: metadata.id ?? fileBasename,
    name: metadata.name ?? fileBasename,
    version: metadata.version ?? '1.0.0',
    description: metadata.description ?? '',
    author: metadata.author ?? 'MarketMind',
    tags: metadata.tags ?? [],
    status: metadata.status ?? 'active',
    enabled: metadata.enabled ?? true,
    parameters: metadata.parameters ?? {},
    filters: metadata.filters ?? {},
    requiresTimeframes: declaredTimeframes,
    testedTimeframes: metadata.testedTimeframes ?? [],
  };
};

// Matches `request.security(<symbol>, 'TF', ...)` and `request.security(<symbol>,"TF",...)`.
// We extract the second positional argument (timeframe string literal).
// Variable references for the TF arg are NOT extracted — strategies that
// build TF strings dynamically must use the explicit `@requires-tf`
// header to opt in.
const REQUEST_SECURITY_REGEX = /request\.security\s*\(\s*[^,]+,\s*['"]([^'"]+)['"]/g;

const extractRequestedTimeframes = (source: string): string[] => {
  const out = new Set<string>();
  for (const m of source.matchAll(REQUEST_SECURITY_REGEX)) {
    if (m[1]) out.add(m[1]);
  }
  return Array.from(out);
};

export class PineStrategyLoader {
  private directories: string[];
  private cache: Map<string, PineStrategy> = new Map();
  private dirMtimeCache: Map<string, number> = new Map();

  constructor(directories: string[], private readonly codedStrategies: readonly PineStrategy[] = []) {
    this.directories = directories;
  }

  async loadAll(): Promise<PineStrategy[]> {
    const strategies: PineStrategy[] = [...this.codedStrategies];

    for (const dir of this.directories) {
      const files = await this.findPineFiles(dir);
      for (const filePath of files) {
        const strategy = await this.loadFile(filePath);
        strategies.push(strategy);
      }
    }

    return strategies;
  }

  async loadAllCached(): Promise<PineStrategy[]> {
    let needsReload = false;

    for (const dir of this.directories) {
      const dirStat = await stat(dir).catch(() => null);
      if (!dirStat) continue;

      const mtime = dirStat.mtimeMs;
      if (this.dirMtimeCache.get(dir) !== mtime) {
        this.dirMtimeCache.set(dir, mtime);
        needsReload = true;
      }
    }

    if (!needsReload && this.cache.size > 0) {
      return Array.from(this.cache.values());
    }

    const strategies = await this.loadAll();
    this.cache.clear();
    for (const s of strategies) {
      this.cache.set(s.metadata.id, s);
    }

    return strategies;
  }

  async loadFile(filePath: string): Promise<PineStrategy> {
    const source = await readFile(filePath, 'utf-8');
    const metadata = parseMetadata(source, filePath);

    return { metadata, source, filePath };
  }

  loadFromString(source: string, id?: string): PineStrategy {
    const metadata = parseMetadata(source, id ?? 'inline');

    return {
      metadata: { ...metadata, id: id ?? metadata.id },
      source,
      filePath: 'inline',
    };
  }

  getById(id: string): PineStrategy | undefined {
    return this.cache.get(id);
  }

  private async findPineFiles(directory: string): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith(PINE_EXTENSION))
      .map((e) => join(directory, e.name))
      .sort();
  }
}
