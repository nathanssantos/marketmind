import { NOTICE_PARAMS } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import en from './en/translation.json';
import es from './es/translation.json';
import fr from './fr/translation.json';
import pt from './pt/translation.json';

const LOCALES: Record<string, { notices: Record<string, { title: string; message: string }> }> = { en, es, fr, pt };

const placeholdersOf = (text: string): string[] => [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name ?? ''))].sort();

describe.each(Object.entries(LOCALES))('notice strings in %s', (_language, { notices }) => {
  it('has the same keys as the notices the backend can send', () => {
    expect(Object.keys(notices).sort()).toEqual(Object.keys(NOTICE_PARAMS).sort());
  });

  it.each(Object.entries(NOTICE_PARAMS))('gives %s a title without placeholders and a message with every param', (key, params) => {
    expect(notices[key]?.title).toBeTruthy();
    expect(placeholdersOf(notices[key]?.title ?? '')).toEqual([]);
    expect(placeholdersOf(notices[key]?.message ?? '')).toEqual([...params].sort());
  });
});
