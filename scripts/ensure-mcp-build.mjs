#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PACKAGES_DIR = path.join(REPO_ROOT, 'packages');

const isBuilt = (server) => existsSync(path.join(PACKAGES_DIR, server, 'dist', 'index.js'));

const missingBuilds = () => readdirSync(PACKAGES_DIR).filter((name) => name.startsWith('mcp-') && !isBuilt(name));

const build = (servers) => {
  console.log(`[ensure-mcp-build] building ${servers.join(', ')}`);
  const { status } = spawnSync('pnpm', ['mcp:build'], { cwd: REPO_ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0) console.log('[ensure-mcp-build] failed: run `pnpm mcp:build` by hand to enable .mcp.json');
};

const missing = process.env.CI ? [] : missingBuilds();
if (missing.length > 0) build(missing);
