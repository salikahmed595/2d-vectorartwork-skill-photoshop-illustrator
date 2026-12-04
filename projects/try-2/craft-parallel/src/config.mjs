/**
 * Where the engines are, and pool defaults.
 * Order: CRAFT_VECTORCRAFT_CLI / CRAFT_PHOTOCRAFT_CLI, then the photocraft / vectorcraft MCP servers
 * registered in ~/.claude.json, then the default ArtCraft install folder. Nothing is installed or registered here.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function fromClaudeJson(app) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
    const cmd = cfg?.mcpServers?.[app]?.command;
    return typeof cmd === 'string' ? cmd : null;
  } catch { return null; }
}

function defaultInstall(app) {
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const folder = app === 'photocraft' ? 'PhotoCraft' : 'VectorCraft';
  return path.join(base, 'Programs', 'ArtCraft', folder, `${app}-cli${process.platform === 'win32' ? '.exe' : ''}`);
}

export function findCli(app) {
  const env = process.env[`CRAFT_${app.toUpperCase()}_CLI`];
  for (const c of [env, fromClaudeJson(app), defaultInstall(app)]) if (c && exists(c)) return c;
  return null;
}

export const findClis = () => ({ photocraft: findCli('photocraft'), vectorcraft: findCli('vectorcraft') });

/** Default worker count: leave two cores for the OS and the agents themselves; at least 2, at most 8. */
export function defaultConcurrency() {
  const n = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(2, Math.min(8, n - 2));
}
