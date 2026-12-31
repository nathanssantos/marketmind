#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const PACKAGES_DIR = path.resolve(import.meta.dirname, '..', 'packages');
const CONFIG_PATH = process.env.MM_MCP_CLAUDE_CONFIG_PATH ?? path.join(homedir(), '.claude.json');
const NAMESPACE = 'marketmind-';

const isDryRun = process.argv.includes('--dry-run');
const isUninstall = process.argv.includes('--uninstall');

const log = (message) => console.log(`[mcp-install] ${message}`);
const isOurs = ([name]) => name.startsWith(NAMESPACE);

const serverEntry = async (packageName) => {
  const packageDir = path.join(PACKAGES_DIR, packageName);
  const { main, mcp } = JSON.parse(await readFile(path.join(packageDir, 'package.json'), 'utf8'));
  const name = packageName.replace('mcp-', NAMESPACE);
  return [name, { command: 'node', args: [path.resolve(packageDir, main)], ...(mcp?.env ? { env: mcp.env } : {}) }];
};

const ourServers = async () => {
  const packages = (await readdir(PACKAGES_DIR)).filter((name) => name.startsWith('mcp-'));
  return Promise.all(packages.map(serverEntry));
};

const readConfig = async () => {
  const content = existsSync(CONFIG_PATH) ? await readFile(CONFIG_PATH, 'utf8') : '';
  return content.trim() ? JSON.parse(content) : {};
};

const config = await readConfig();
const otherServers = Object.entries(config.mcpServers ?? {}).filter((entry) => !isOurs(entry));
const servers = isUninstall ? [] : await ourServers();
const mcpServers = Object.fromEntries([...otherServers, ...servers]);

if (isDryRun) {
  log(`would write to ${CONFIG_PATH}:`);
  console.log(JSON.stringify(Object.fromEntries(servers), null, 2));
} else {
  await writeFile(CONFIG_PATH, `${JSON.stringify({ ...config, mcpServers }, null, 2)}\n`, 'utf8');
  const outcome = isUninstall ? 'removed the MarketMind servers from' : `registered ${servers.length} servers in`;
  log(`${outcome} ${CONFIG_PATH}`);
  log('Restart Claude Code to load the change.');
}
