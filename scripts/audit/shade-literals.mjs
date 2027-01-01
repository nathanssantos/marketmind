#!/usr/bin/env node
import path from 'node:path';
import { auditSources, matchesOf, RENDERER_DIR, sourceFiles } from './source-audit.mjs';

const HUE = '(?:red|green|blue|yellow|orange|purple|gray|pink|teal|cyan)';
const SHADE = String.raw`\.\d{2,3}`;
const PROP = String.raw`\b(?:color|bg|border(?:Left|Top|Right|Bottom)?Color|valueColor)`;

const USE_TOKENS = 'Use a semantic token (docs/UI_STYLE_GUIDE.md, Color tokens).';
const pattern = (source, flags = 'g') => matchesOf(new RegExp(source, flags));

const RULES = [
  { name: 'shade-in-prop', instead: USE_TOKENS, find: pattern(`${PROP}="${HUE}${SHADE}"`) },
  { name: 'shade-in-object', instead: USE_TOKENS, find: pattern(`${PROP}:\\s*['"]${HUE}${SHADE}['"]`) },
  { name: 'shade-in-template', instead: USE_TOKENS, find: pattern(`${PROP}=\\{\`\\$\\{[^}\`]+\\}${SHADE}\`\\}`) },
  {
    name: 'long-short-shade-pair',
    instead: 'Use trading.long / trading.short or trading.profit / trading.loss.',
    find: pattern(`${PROP}=\\{[^}]*'(?:green|red)${SHADE}'[^}]*'(?:green|red)${SHADE}'`),
  },
  {
    name: 'dark-override',
    instead: 'Drop it: semantic tokens already follow the theme.',
    find: pattern(String.raw`_dark=\{\{|^\s*_dark:\s*\{`, 'gm'),
  },
  {
    name: 'tinted-card',
    instead: 'Use <Callout>, or a plain Stack without the tint.',
    find: pattern(`\\bbg="${HUE}\\.subtle"[^>]*\\bborderColor="${HUE}\\.muted"`),
  },
];

const components = await sourceFiles(path.join(RENDERER_DIR, 'components'));
await auditSources({ audit: 'shade-literals', files: components, rules: RULES });
