#!/usr/bin/env node
import { auditSources, matchesOf, sourceFiles } from './source-audit.mjs';

const DIALOG_PROPS = /interface\s+\w*DialogProps\s[^{]*\{[^}]+\}/g;

const outsidePrimitives = (find) => (file) => (file.isUiPrimitive ? [] : find(file));

const repeatsDialogControlProps = ({ text, declaration }) =>
  !text.includes('DialogControlProps') && /\bisOpen\s*:\s*boolean/.test(declaration) && /\bonClose\s*:\s*\(/.test(declaration);

const RULES = [
  {
    name: 'modal-file-suffix',
    instead: 'Name the file *Dialog.tsx.',
    find: (file) => (file.path.endsWith('Modal.tsx') ? [{ line: 1, text: 'file name' }] : []),
  },
  {
    name: 'raw-dialog-root',
    instead: 'Use <DialogShell> or <FormDialog>.',
    find: outsidePrimitives(matchesOf(/<Dialog\.?Root\b/g)),
  },
  {
    name: 'raw-maxw-on-dialog',
    instead: 'Use <DialogShell size="...">.',
    find: outsidePrimitives(matchesOf(/<Dialog\.?Content[^>]*\bmaxW=/g)),
  },
  {
    name: 't-with-fallback',
    instead: 'Drop the second argument: the locale files are the only source of texts.',
    find: matchesOf(/\bt\(\s*(?:'[^']+'|"[^"]+")\s*,\s*(?:'[^']+'|"[^"]+")\s*[,)]/g),
  },
  {
    name: 'props-not-extending-base',
    instead: 'Extend DialogControlProps.',
    find: outsidePrimitives((file) =>
      matchesOf(DIALOG_PROPS)(file).filter(({ text }, index) =>
        repeatsDialogControlProps({ text, declaration: file.content.match(DIALOG_PROPS)[index] }),
      ),
    ),
  },
];

await auditSources({ audit: 'dialog-rules', files: await sourceFiles(), rules: RULES });
