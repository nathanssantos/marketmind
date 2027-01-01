import { readFileSync, writeFileSync } from 'node:fs';

export const readJsonFile = <T extends object>(path: string): Partial<T> => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return {};
  }
};

export const setInJsonFile = (path: string, key: string, entry: unknown): void =>
  writeFileSync(path, JSON.stringify({ ...readJsonFile<Record<string, unknown>>(path), [key]: entry }, null, 2));
