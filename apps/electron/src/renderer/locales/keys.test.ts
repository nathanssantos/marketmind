import { describe, expect, it } from 'vitest';
import { PANEL_REGISTRY } from '../grid/panel-registry';
import en from './en/translation.json';
import es from './es/translation.json';
import fr from './fr/translation.json';
import pt from './pt/translation.json';

type Copy = { [key: string]: string | Copy };

const flatten = (copy: Copy, prefix = ''): Array<[string, string]> =>
  Object.entries(copy).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value] as [string, string]] : flatten(value, `${prefix}${key}.`),
  );

const placeholdersOf = (text: string): string[] => (text.match(/\{\{\s*\w+/g) ?? []).map((name) => name.replace(/\W/g, '')).sort();

const english = new Map(flatten(en));

describe.each([
  ['pt', pt],
  ['es', es],
  ['fr', fr],
])('strings in %s', (_language, locale) => {
  const translated = new Map(flatten(locale));

  it('have every key that exists in English', () => {
    expect([...english.keys()].filter((key) => !translated.has(key))).toEqual([]);
  });

  it('keep the placeholders of the English text', () => {
    const differing = [...english].filter(
      ([key, text]) => translated.has(key) && placeholdersOf(translated.get(key) ?? '').join() !== placeholdersOf(text).join(),
    );

    expect(differing.map(([key]) => key)).toEqual([]);
  });
});

describe('panel names', () => {
  it('exist for every panel of the grid', () => {
    const titleKeys = Object.values(PANEL_REGISTRY).map((panel) => panel.titleKey);

    expect(titleKeys.filter((key) => !english.has(key))).toEqual([]);
  });
});
