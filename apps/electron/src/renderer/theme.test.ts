import { system } from '@marketmind/tokens';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCES = [
  { folder: __dirname, pattern: '**/*.tsx' },
  { folder: join(__dirname, '../../../../packages/ui/src'), pattern: '**/*.tsx' },
];
const COLOR_VALUES = ['"[^"]*"', "'[^']*'", '\\{[^}]*\\}'].map(
  (value) => new RegExp(`\\b(?:background|bg|color|fill|stroke|\\w+Color)\\s*[=:]\\s*(${value})`, 'g'),
);
const TOKEN_NAME = /["']([a-z][a-zA-Z]*(?:\.[a-zA-Z0-9]+)+)(?:\/\d+)?["']/g;
const COLOR_VARIABLE = /var\(--chakra-colors-([\w-]+)\)/g;

const variables = new Set(system.tokens.allTokens.map((token) => token.extensions.cssVar?.var));

const isKnownColor = (name: string): boolean =>
  name.startsWith('colorPalette.') || system.tokens.getByName(`colors.${name}`) !== undefined;

const unknownColorsOf = (source: string): string[] => [
  ...COLOR_VALUES.flatMap((pattern) => [...source.matchAll(pattern)])
    .flatMap(([, value = '']) => [...value.matchAll(TOKEN_NAME)].map(([, name = '']) => name))
    .filter((name) => !isKnownColor(name)),
  ...[...source.matchAll(COLOR_VARIABLE)].map(([, name = '']) => name).filter((name) => !variables.has(`--chakra-colors-${name}`)),
];

describe('the colours named in the screens', () => {
  it('all exist in the theme', () => {
    const unknown = SOURCES.flatMap(({ folder, pattern }) =>
      globSync(pattern, { cwd: folder })
        .filter((file) => !file.includes('.test.'))
        .flatMap((file) => unknownColorsOf(readFileSync(join(folder, file), 'utf8')).map((name) => `${file}: ${name}`)));

    expect(unknown).toEqual([]);
  });

  it.each(['fg.error', 'border.error', 'border.emphasized', 'fg.subtle'])('keep %s, which the base components use', (name) => {
    expect(isKnownColor(name)).toBe(true);
  });
});
