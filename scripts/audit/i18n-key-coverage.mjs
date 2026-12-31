#!/usr/bin/env node
import { reportViolations, sourceFiles } from './source-audit.mjs';
import { loadTranslationKeys, REFERENCE_LOCALE } from './translations.mjs';

const LITERAL_KEY = /\bt\(\s*(?:'(?<single>[^'\\]+)'|"(?<double>[^"\\]+)")/g;
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/;

const withoutPlural = (key) => key.replace(PLURAL_SUFFIX, '');
const comparable = (keys) => new Set([...keys].map(withoutPlural));
const missingFrom = (keys, expected) => [...expected].filter((key) => !keys.has(key)).sort();

const translations = await loadTranslationKeys();
const reference = comparable(translations.get(REFERENCE_LOCALE));

const files = await sourceFiles();
const usedKeys = new Set(
  files
    .flatMap(({ content }) => [...content.matchAll(LITERAL_KEY)].map(({ groups }) => groups.single ?? groups.double))
    .filter((key) => key.includes('.')),
);

const violations = [
  ...missingFrom(reference, usedKeys).map((key) => `${key}  is used but has no text in ${REFERENCE_LOCALE}`),
  ...[...translations].flatMap(([locale, rawKeys]) => {
    const keys = comparable(rawKeys);
    return [
      ...missingFrom(keys, reference).map((key) => `${key}  is missing in ${locale}`),
      ...missingFrom(reference, keys).map((key) => `${key}  exists in ${locale} but not in ${REFERENCE_LOCALE}`),
    ];
  }),
];

reportViolations('i18n-key-coverage', violations, `${usedKeys.size} used keys and ${translations.size} locales`);
