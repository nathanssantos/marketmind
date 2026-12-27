import { describe, expect, it } from 'vitest';
import en from './en/translation.json';
import es from './es/translation.json';
import fr from './fr/translation.json';
import pt from './pt/translation.json';

type Copy = { [key: string]: string | Copy };

const SECTIONS = ['opportunityCost', 'pyramiding'] as const;
const SAME_WORD_AS_IN_ENGLISH: Record<string, string[]> = {
  pt: ['modeFibonacci'],
  es: ['modeFibonacci'],
  fr: ['modeFibonacci', 'modeLabel'],
};

const flatten = (copy: Copy, prefix = ''): Record<string, string> =>
  Object.entries(copy).reduce<Record<string, string>>(
    (flat, [key, value]) =>
      typeof value === 'string' ? { ...flat, [`${prefix}${key}`]: value } : { ...flat, ...flatten(value, `${prefix}${key}.`) },
    {},
  );

describe.each(SECTIONS)('watcher settings text: %s', (section) => {
  const english = flatten(en.settings.algorithmicAutoTrading[section]);

  it.each([
    ['pt', pt],
    ['es', es],
    ['fr', fr],
  ])('is translated in the section the screen reads in %s', (language, locale) => {
    const translated = flatten(locale.settings.algorithmicAutoTrading[section]);
    const leftInEnglish = Object.keys(english).filter((key) => translated[key] === english[key]);

    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort());
    expect(leftInEnglish.filter((key) => !SAME_WORD_AS_IN_ENGLISH[language]?.includes(key))).toEqual([]);
  });
});
