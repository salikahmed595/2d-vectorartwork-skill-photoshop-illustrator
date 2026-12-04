// A minimal MCP stdio client for the E2E tests and the benchmark: spawns bin/craft-parallel.mjs and calls tools.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'craft-parallel.mjs');

export async function startServer({ jobsRoot, concurrency, maxSessions = 16 }) {
  const args = [BIN, '--jobs-root', jobsRoot, '--max-sessions', String(maxSessions)];
  if (concurrency) args.push('--concurrency', String(concurrency));
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const pending = new Map(); let next = 0;
  createInterface({ input: child.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); p(m); }
  });
  const rpc = (method, params) => new Promise((resolve) => { const id = ++next; pending.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

  /** Call a tool; resolves to the parsed result, rejects with the tool's error text. */
  async function call(name, args = {}) {
    const m = await rpc('tools/call', { name, arguments: args });
    const text = m.result?.content?.[0]?.text ?? JSON.stringify(m.error);
    if (m.error || m.result?.isError) throw new Error(text);
    return JSON.parse(text);
  }
  async function stop() {
    const gone = new Promise((r) => child.once('exit', r));
    child.stdin.end();
    const t = setTimeout(() => child.kill(), 15000);
    await gone; clearTimeout(t);
  }
  return { call, rpc, stop, stderr: () => stderr };
}
