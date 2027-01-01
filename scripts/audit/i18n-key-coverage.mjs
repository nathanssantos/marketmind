#!/usr/bin/env node
import { reportViolations, sourceFiles } from './source-audit.mjs';
import { loadTranslationKeys, REFERENCE_LOCALE } from './translations.mjs';

const LITERAL_KEY = /\bt\(\s*(?:'(?<single>[^'\\]+)'|"(?<double>[^"\\]+)"|`(?<template>[^`$\\]+)`)/g;
const TEXT_CONSTANT = /\bconst (?<name>[A-Z][A-Z\d_]*) = '(?<text>[^'\\]+)'/g;
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/;

const withoutPlural = (key) => key.replace(PLURAL_SUFFIX, '');
const comparable = (keys) => new Set([...keys].map(withoutPlural));
const missingFrom = (keys, expected) => [...expected].filter((key) => !keys.has(key)).sort();

const withConstantsWrittenOut = (content) =>
  [...content.matchAll(TEXT_CONSTANT)].reduce(
    (written, { groups }) => written.replaceAll(`\${${groups.name}}`, groups.text),
    content,
  );

const literalKeysOf = ({ content }) =>
  [...withConstantsWrittenOut(content).matchAll(LITERAL_KEY)].map(
    ({ groups }) => groups.single ?? groups.double ?? groups.template,
  );

const translations = await loadTranslationKeys();
const reference = comparable(translations.get(REFERENCE_LOCALE));

const files = await sourceFiles();
const usedKeys = new Set(
  files
    .flatMap(literalKeysOf)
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
