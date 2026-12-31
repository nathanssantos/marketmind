import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export const RENDERER_DIR = path.resolve('apps/electron/src/renderer');
export const LIST_ONLY = process.argv.includes('--list');

const UI_PRIMITIVES_DIR = path.join(RENDERER_DIR, 'components', 'ui');
const TEST_FILE = /\.(?:test|spec)\.tsx?$/;
const SOURCE_FILE = /\.tsx?$/;

const isTest = (file) => TEST_FILE.test(file) || file.split(path.sep).includes('__tests__');

export const sourceFiles = async (directory = RENDERER_DIR) => {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  return Promise.all(
    files
      .filter((file) => SOURCE_FILE.test(file) && !isTest(file))
      .map(async (file) => ({
        path: path.relative(process.cwd(), file),
        isUiPrimitive: file.startsWith(UI_PRIMITIVES_DIR),
        content: await readFile(file, 'utf8'),
      })),
  );
};

const lineAt = (content, index) => content.slice(0, index).split('\n').length;

export const matchesOf = (pattern) => (file) =>
  [...file.content.matchAll(pattern)].map((match) => ({ line: lineAt(file.content, match.index), text: match[0].split('\n')[0] }));

export const reportViolations = (audit, violations, scope) => {
  if (violations.length === 0) {
    console.log(`${audit}: clean (${scope})`);
    return;
  }
  for (const violation of violations) console.log(violation);
  console.log(`\n${audit}: ${violations.length} violation(s) in ${scope}`);
  if (!LIST_ONLY) process.exitCode = 1;
};

export const auditSources = async ({ audit, files, rules }) => {
  const violations = rules.flatMap(({ name, instead, find }) =>
    files.flatMap((file) => find(file).map(({ line, text }) => `${file.path}:${line}  [${name}]  ${text}\n    ${instead}`)),
  );
  reportViolations(audit, violations, `${files.length} files`);
};
