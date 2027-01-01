#!/usr/bin/env node
import { auditSources, matchesOf, sourceFiles } from './source-audit.mjs';

const NOT_PANELS = /\/(?:components\/ui|utils|services|store|hooks)\/|\/Chart\/(?:orderLine|render|chartContext|drawings\/[A-Z]|crosshair|tooltip)/i;

const BOX_TAG = /<Box\s[^>]*>/g;
const RECORD_ROW_PROPS = [/\bborderWidth="1px"/, /\bborderColor="border(?:\.[a-z]+)?"/, /\bborderRadius="md"/, /\bp[xy]?=\{[23]\}/];

const RULES = [
  {
    name: 'bespoke-record-row',
    instead: 'Use <RecordRow density="compact|card">.',
    find: (file) => {
      const tags = file.content.match(BOX_TAG) ?? [];
      return matchesOf(BOX_TAG)(file).filter((_, index) => RECORD_ROW_PROPS.every((prop) => prop.test(tags[index])));
    },
  },
  {
    name: 'bespoke-loading-text',
    instead: 'Use the Spinner panel combo (MM.spinner.panel).',
    find: matchesOf(/<(?:Text|MetaText)[^>]*>\{\s*t\(\s*['"]common\.loading['"]\s*\)\s*\}<\//g),
  },
];

const panels = (await sourceFiles()).filter((file) => !NOT_PANELS.test(file.path));
await auditSources({ audit: 'panel-rules', files: panels, rules: RULES });
