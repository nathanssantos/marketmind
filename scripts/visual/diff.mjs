#!/usr/bin/env node
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

const SCREENSHOT_DIR = path.resolve('apps/electron/screenshots');
const BASELINE_DIR = path.join(SCREENSHOT_DIR, 'baseline');
const MAX_DIFF_PIXELS = Number(process.env.VISUAL_DIFF_MAX_PIXELS ?? 40_000);
const THRESHOLD = Number(process.env.VISUAL_DIFF_THRESHOLD ?? 0.2);

const STYLES = `
body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;background:#1a1a1a;color:#eee;margin:0;padding:24px}
h1{font-size:18px;margin:0 0 24px}
section{margin-bottom:32px;padding-bottom:16px;border-bottom:1px solid #333}
section h2{font-size:14px;margin:0 0 4px;color:#aaa;font-weight:600;font-family:monospace}
.row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px}
figure{margin:0;display:flex;flex-direction:column;gap:8px}
figcaption,p{font-size:11px;color:#888}
img{max-width:100%;border:1px solid #333;border-radius:4px;background:#000}`;

const pngNamesIn = async (directory) => (await readdir(directory)).filter((name) => name.endsWith('.png')).sort();

const latestSession = async () => {
  const sessions = (await readdir(SCREENSHOT_DIR)).filter((name) => /^\d{4}-\d{2}-\d{2}T/.test(name)).sort();
  if (sessions.length === 0) throw new Error(`no gallery session under ${SCREENSHOT_DIR}`);
  return path.join(SCREENSHOT_DIR, sessions.at(-1));
};

const compare = async (name, sessionDir) => {
  const [baselinePng, sessionPng] = await Promise.all([readFile(path.join(BASELINE_DIR, name)), readFile(path.join(sessionDir, name))]);
  const baseline = PNG.sync.read(baselinePng);
  const session = PNG.sync.read(sessionPng);
  const { width, height } = baseline;
  if (width !== session.width || height !== session.height) {
    return { name, passed: false, summary: 'the image has another size', images: { baselinePng, sessionPng } };
  }
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(baseline.data, session.data, diff.data, width, height, { threshold: THRESHOLD });
  return {
    name,
    passed: diffPixels <= MAX_DIFF_PIXELS,
    summary: `${diffPixels}px, ${((100 * diffPixels) / (width * height)).toFixed(3)}%`,
    images: { baselinePng, sessionPng, diffPng: PNG.sync.write(diff) },
  };
};

const figure = (caption, png) =>
  png ? `<figure><figcaption>${caption}</figcaption><img src="data:image/png;base64,${png.toString('base64')}" alt="${caption}"/></figure>` : '';

const section = ({ name, summary, images }) => `<section><h2>${name}</h2><p>${summary}</p><div class="row">
${figure('baseline', images.baselinePng)}${figure('session', images.sessionPng)}${figure('diff', images.diffPng)}</div></section>`;

const page = (title, failures) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title><style>${STYLES}</style></head>
<body><h1>${title}</h1>${failures.map(section).join('')}</body></html>`;

const writeReport = async (sessionDir, failures) => {
  const reportDir = path.join(sessionDir, 'diffs');
  await mkdir(reportDir, { recursive: true });
  await Promise.all(
    failures
      .filter(({ images }) => images.diffPng)
      .map(({ name, images }) => writeFile(path.join(reportDir, name), images.diffPng)),
  );
  const reportPath = path.join(reportDir, 'index.html');
  await writeFile(reportPath, page(`Visual diff: ${path.basename(sessionDir)}`, failures), 'utf8');
  return reportPath;
};

const printList = (title, lines) => {
  if (lines.length > 0) console.log(['', title, ...lines.map((line) => `  ${line}`)].join('\n'));
};

const sessionDir = process.argv[2] ? path.resolve(process.argv[2]) : await latestSession();
const baselineNames = await pngNamesIn(BASELINE_DIR);
const sessionNames = await pngNamesIn(sessionDir);
const missing = baselineNames.filter((name) => !sessionNames.includes(name));

const failures = [];
for (const name of baselineNames.filter((baselineName) => sessionNames.includes(baselineName))) {
  const comparison = await compare(name, sessionDir);
  if (!comparison.passed) failures.push(comparison);
}

console.log(`${sessionDir} against ${BASELINE_DIR}, up to ${MAX_DIFF_PIXELS} different pixels per image`);
console.log(`${baselineNames.length - missing.length - failures.length} pass, ${failures.length} fail, ${missing.length} missing`);
printList('Different:', failures.map(({ name, summary }) => `${name}  ${summary}`));
printList('Missing from the session:', missing);
printList('New in the session:', sessionNames.filter((name) => !baselineNames.includes(name)));
if (failures.length > 0) console.log(`\nReport: ${await writeReport(sessionDir, failures)}`);
if (failures.length + missing.length > 0) process.exitCode = 1;
