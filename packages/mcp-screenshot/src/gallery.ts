import type { Theme } from '@marketmind/agent-kit/app';
import path from 'node:path';

export interface Capture {
  label: string;
  path: string;
  theme: Theme;
}

const STYLE = `
body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#1a1a1a;color:#eee;margin:0;padding:24px}
h1{font-size:18px;margin:0 0 24px}
section{margin-bottom:32px;padding-bottom:16px;border-bottom:1px solid #333}
section h2{font-size:14px;margin:0 0 12px;color:#aaa;font-weight:600}
.row{display:flex;gap:16px;flex-wrap:wrap}
figure{margin:0;display:flex;flex-direction:column;gap:8px}
figcaption{font-size:11px;color:#888;text-transform:uppercase;letter-spacing:.05em}
img{max-width:680px;border:1px solid #333;border-radius:4px}
`;

const figureOf = ({ label, path: file, theme }: Capture): string =>
  `<figure><figcaption>${theme}</figcaption><img src="./${path.basename(file)}" alt="${label} ${theme}"/></figure>`;

const sectionOf = (label: string, captures: Capture[]): string =>
  `<section><h2>${label}</h2><div class="row">${captures.map(figureOf).join('')}</div></section>`;

export const renderGallery = (captures: Capture[]): string => {
  const sections = [...Map.groupBy(captures, ({ label }) => label)].map(([label, group]) => sectionOf(label, group));
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>MarketMind screenshot gallery</title><style>${STYLE}</style></head><body>
<h1>MarketMind screenshot gallery — ${new Date().toISOString()}</h1>
${sections.join('')}
</body></html>`;
};
