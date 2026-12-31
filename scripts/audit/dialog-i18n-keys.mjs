#!/usr/bin/env node
import { reportViolations } from './source-audit.mjs';
import { loadTranslationKeys, REFERENCE_LOCALE } from './translations.mjs';

const DIALOG_KEY = /\.dialogs\.\w+\.(?<leaf>.+)$/;

const ALLOWED_LEAVES = [
  /^(?:title|description|submit|cancel|success|failure|empty|emptyTitle|emptyDescription|loading)$/,
  /^confirm\.(?:title|body|cta)$/,
  /^field\.\w+\.(?:label|helper|placeholder|error)$/,
  /^section\.\w+\.(?:title|description)$/,
  /^message\.\w+$/,
];

const isAllowed = (key) => {
  const leaf = DIALOG_KEY.exec(key).groups.leaf;
  return ALLOWED_LEAVES.some((allowed) => allowed.test(leaf));
};

const dialogKeys = [...(await loadTranslationKeys()).get(REFERENCE_LOCALE)].filter((key) => DIALOG_KEY.test(key));
const violations = dialogKeys.filter((key) => !isAllowed(key)).map((key) => `${key}  is not a key of the dialog convention`);

reportViolations('dialog-i18n-keys', violations, `${dialogKeys.length} dialog keys`);
