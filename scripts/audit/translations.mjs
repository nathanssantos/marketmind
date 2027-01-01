import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { RENDERER_DIR } from './source-audit.mjs';

const LOCALES_DIR = path.join(RENDERER_DIR, 'locales');

export const REFERENCE_LOCALE = 'en';

const textsOf = (node, prefix = '') =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'object' ? textsOf(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  );

export const loadTranslationKeys = async () => {
  const entries = await readdir(LOCALES_DIR, { withFileTypes: true });
  const locales = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return new Map(
    await Promise.all(
      locales.map(async (locale) => {
        const file = await readFile(path.join(LOCALES_DIR, locale, 'translation.json'), 'utf8');
        return [locale, new Set(textsOf(JSON.parse(file)))];
      }),
    ),
  );
};
