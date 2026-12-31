import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const strategyDirs = {
  builtin: process.env.MM_MCP_STRATEGY_BUILTIN_DIR ?? path.resolve('apps/backend/strategies/builtin'),
  user: process.env.MM_MCP_STRATEGY_USER_DIR ?? path.resolve('apps/backend/strategies/user'),
};

type StrategySource = keyof typeof strategyDirs;

const SOURCES: StrategySource[] = ['builtin', 'user'];
const PINE_EXTENSION = '.pine';
const VERSION_DIRECTIVE = '//@version=5';
const HEADER_LINE = /^\/\/\s*@(\w+)\s+(\S.*)$/;
const STRATEGY_ID = /^[a-z0-9-]+$/;
const TEXT_KEYS = new Set(['id', 'name', 'version', 'description', 'author', 'strategyType', 'momentumType', 'timeframes']);
const LIST_KEY = 'tags';

interface StrategyHeader {
  id?: string;
  name?: string;
  version?: string;
  description?: string;
  author?: string;
  tags?: string[];
  strategyType?: string;
  momentumType?: string;
  timeframes?: string;
}

interface StrategySummary extends StrategyHeader {
  id: string;
  name: string;
  source: StrategySource;
  filename: string;
}

const splitList = (text: string): string[] =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export const parseHeader = (pine: string): StrategyHeader => {
  const lines = pine.split('\n').map((line) => line.trim());
  const firstCodeLine = lines.findIndex((line) => line !== '' && !line.startsWith('//'));
  const headerLines = firstCodeLine === -1 ? lines : lines.slice(0, firstCodeLine);
  const entries = headerLines.flatMap((line): [string, string | string[]][] => {
    const [, key = '', value = ''] = HEADER_LINE.exec(line) ?? [];
    if (key === LIST_KEY) return [[key, splitList(value)]];
    return TEXT_KEYS.has(key) ? [[key, value]] : [];
  });
  return Object.fromEntries(entries);
};

const summaryOf = async (source: StrategySource, filename: string): Promise<StrategySummary> => {
  const header = parseHeader(await readFile(path.join(strategyDirs[source], filename), 'utf8'));
  const id = header.id ?? path.basename(filename, PINE_EXTENSION);
  return { ...header, id, name: header.name ?? id, source, filename };
};

const listSource = async (source: StrategySource): Promise<StrategySummary[]> => {
  const filenames = await readdir(strategyDirs[source]).catch(() => []);
  return Promise.all(filenames.filter((filename) => filename.endsWith(PINE_EXTENSION)).map((filename) => summaryOf(source, filename)));
};

export const listStrategies = async (): Promise<StrategySummary[]> => {
  const summaries = await Promise.all(SOURCES.map(listSource));
  return summaries.flat().sort((a, b) => a.id.localeCompare(b.id));
};

const isMissingFile = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

const readIfPresent = async (file: string): Promise<string | null> => {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
};

const strategyFile = (source: StrategySource, id: string): string => {
  if (!STRATEGY_ID.test(id)) throw new Error(`invalid id (use lowercase, digits, hyphens): ${id}`);
  return path.join(strategyDirs[source], `${id}${PINE_EXTENSION}`);
};

export const exportStrategy = async (id: string): Promise<{ id: string; source: StrategySource; filename: string; pine: string }> => {
  for (const source of SOURCES) {
    const file = strategyFile(source, id);
    const pine = await readIfPresent(file);
    if (pine !== null) return { id, source, filename: path.basename(file), pine };
  }
  throw new Error(`strategy not found: ${id}`);
};

export const headerProblem = (pine: string, expectedId: string): string | null => {
  const { id, name } = parseHeader(pine);
  if (!id) return 'missing `// @id` header';
  if (id !== expectedId) return `header @id (${id}) does not match requested id (${expectedId})`;
  if (!name) return 'missing `// @name` header';
  return pine.includes(VERSION_DIRECTIVE) ? null : `missing \`${VERSION_DIRECTIVE}\` directive`;
};

export interface NewStrategy {
  id: string;
  pine: string;
  overwrite: boolean;
}

export const createUserStrategy = async ({ id, pine, overwrite }: NewStrategy): Promise<{ filepath: string }> => {
  const filepath = strategyFile('user', id);
  const problem = headerProblem(pine, id);
  if (problem) throw new Error(`pine validation failed: ${problem}`);
  if (!overwrite && (await readIfPresent(filepath)) !== null) {
    throw new Error(`strategy already exists at ${filepath} — pass overwrite=true to replace`);
  }
  await mkdir(strategyDirs.user, { recursive: true });
  await writeFile(filepath, pine, 'utf8');
  return { filepath };
};
