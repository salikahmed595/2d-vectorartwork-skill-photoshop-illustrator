/**
 * One engine process per asset.
 *   VectorCraftSession — `vectorcraft-cli mcp` (headless), spoken to as an MCP client over stdio.
 *   PhotoCraftSession  — `photocraft-cli serve` (headless), JSON lines {id, method, params} over stdio.
 * Each process is confined by the engine itself to the asset's folder (write) plus any read roots given.
 * A session handles one call at a time; the Scheduler makes sure of that.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

export class EngineError extends Error {
  constructor(message, detail) { super(message); this.name = 'EngineError'; this.detail = detail; }
}

const DEFAULT_TIMEOUT_MS = Number(process.env.CRAFT_CALL_TIMEOUT_MS) || 120_000;
const BATCH_CHUNK = 256; // VectorCraft command_batch maxItems

/** Request/response over a child's stdio, matched by id. */
class LineRpc {
  #pending = new Map(); #nextId = 0; #stderr = ''; #dead = null;
  constructor(child, name) {
    this.child = child; this.name = name;
    createInterface({ input: child.stdout }).on('line', (line) => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      const p = msg && this.#pending.get(msg.id);
      if (p) { this.#pending.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); }
    });
    child.stderr.on('data', (d) => { this.#stderr = (this.#stderr + d).slice(-4000); });
    const fail = (why) => {
      this.#dead = why;
      for (const [, p] of this.#pending) { clearTimeout(p.timer); p.reject(new EngineError(`${name} stopped: ${why}`, this.#stderr)); }
      this.#pending.clear();
    };
    child.on('exit', (code, signal) => fail(signal ? `signal ${signal}` : `exit code ${code}`));
    child.on('error', (e) => fail(e.message));
    child.stdin.on('error', () => {});
  }
  get alive() { return this.#dead === null; }
  request(build, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (this.#dead !== null) return Promise.reject(new EngineError(`${this.name} is not running (${this.#dead})`, this.#stderr));
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(id); reject(new EngineError(`${this.name} did not answer within ${timeoutMs} ms`)); }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify(build(id)) + '\n');
    });
  }
  notify(obj) { if (this.#dead === null) this.child.stdin.write(JSON.stringify(obj) + '\n'); }
}

function spawnEngine(cli, args, env = {}, cwd) {
  return spawn(cli, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env } });
}

async function closeChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((r) => child.once('exit', r));
  try { child.stdin.end(); } catch { /* already closed */ }
  const t = setTimeout(() => child.kill(), 2000);
  await gone; clearTimeout(t);
}

const rootArgs = (root, readRoots) => [
  ...[root, ...readRoots].flatMap((r) => ['--automation-read-root', path.resolve(r)]),
  '--automation-write-root', path.resolve(root),
];

/** Leaf objects (paths, shapes, text, images) in a VectorCraft doc_inspect layer tree. */
export function countLeaves(nodes) {
  let n = 0;
  for (const node of nodes ?? []) n += Array.isArray(node.children) ? countLeaves(node.children) : 1;
  return n;
}

export class VectorCraftSession {
  constructor(child) { this.child = child; this.rpc = new LineRpc(child, 'VectorCraft'); this.app = 'vector'; }

  static async start({ cli, root, readRoots = [] }) {
    // VECTORCRAFT_NO_PREFS: no shared preference store, so parallel processes never contend for it.
    const child = spawnEngine(cli, ['mcp', ...rootArgs(root, readRoots)], { VECTORCRAFT_NO_PREFS: '1' }, root);
    const s = new VectorCraftSession(child);
    const init = await s.rpc.request((id) => ({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'craft-parallel', version: '0.1.0' } } }), 30_000);
    if (init.error) throw new EngineError(`VectorCraft did not start: ${init.error.message}`);
    s.rpc.notify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return s;
  }

  /** Call a tool; returns {value, isError} without throwing on a tool-level error. */
  async toolRaw(name, args = {}) {
    const msg = await this.rpc.request((id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }));
    if (msg.error) throw new EngineError(`VectorCraft ${name}: ${msg.error.message}`);
    const text = msg.result?.content?.find((c) => c.type === 'text')?.text ?? '';
    let value; try { value = JSON.parse(text); } catch { value = text; }
    return { value, isError: Boolean(msg.result?.isError) };
  }

  async tool(name, args = {}) {
    const { value, isError } = await this.toolRaw(name, args);
    if (isError) throw new EngineError(`VectorCraft ${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    return value;
  }

  run(id, params = {}) { return this.tool('command_run', { id, params }); }

  async exec(steps) {
    let completed = 0; const results = [];
    for (let i = 0; i < steps.length; i += BATCH_CHUNK) {
      const chunk = steps.slice(i, i + BATCH_CHUNK).map((s) => ({ id: s.id, params: s.params ?? {} }));
      const { value: r, isError } = await this.toolRaw('command_batch', { steps: chunk });
      if (isError && (typeof r !== 'object' || r === null || !Array.isArray(r.results))) {
        throw new EngineError(`steps ${i}–${i + chunk.length - 1} failed: ${typeof r === 'string' ? r : JSON.stringify(r).slice(0, 300)}`, { completed });
      }
      const bad = (r.results ?? []).findIndex((x) => x && x.ok === false);
      if (r.failed > 0 || bad >= 0) {
        const k = bad >= 0 ? bad : (r.completed ?? 0);
        const step = chunk[k]?.id ?? '?';
        throw new EngineError(`step ${i + k} (${step}) failed: ${r.results?.[k]?.error ?? JSON.stringify(r).slice(0, 300)}`, { completed: completed + (r.completed ?? 0) });
      }
      completed += r.completed ?? chunk.length;
      results.push(...(r.results ?? []).map((x) => x.result));
    }
    return { completed, results };
  }

  newDoc(width, height) { return this.run('file.new', { width, height, units: 'Pixels' }); }
  openFile(p) { return this.tool('open_file', { path: path.resolve(p) }); }
  save(p) { return this.tool('save_file', { path: path.resolve(p) }); }
  export(p) { return this.tool('export', { path: path.resolve(p) }); }
  inspect(args = {}) { return this.tool('doc_inspect', args); }
  /** Run one of our vetted script files. The text is sent, so the file need not be inside the asset's read root. */
  async runScript(file, args = {}) {
    const source = await readFile(file, 'utf8');
    const r = await this.run('script.run', { source, name: path.basename(file), args });
    if (r && r.ok === false) throw new EngineError(`${path.basename(file)}: ${r.error?.message ?? r.error ?? JSON.stringify(r).slice(0, 300)}`);
    return r;
  }
  async pathCount() { return countLeaves((await this.inspect()).layers); }
  close() { return closeChild(this.child); }
}

/** Layer names (depth-first) from a PhotoCraft doc.inspect result. */
export function layerNamesOf(info) {
  const out = [];
  const walk = (nodes) => { for (const l of nodes ?? []) { if (l.name) out.push(l.name); walk(l.children ?? l.layers); } };
  walk(info.layers ?? info.layerTree);
  return out;
}

export class PhotoCraftSession {
  constructor(child) { this.child = child; this.rpc = new LineRpc(child, 'PhotoCraft'); this.app = 'raster'; }

  static async start({ cli, root, readRoots = [] }) {
    const child = spawnEngine(cli, ['serve', '--no-gpu', ...rootArgs(root, readRoots)], {}, root);
    const s = new PhotoCraftSession(child);
    await s.call('methods', {}, 30_000);
    return s;
  }

  async call(method, params = {}, timeoutMs) {
    const msg = await this.rpc.request((id) => ({ id, method, params }), timeoutMs);
    if (!msg.ok) throw new EngineError(`PhotoCraft ${method}: ${msg.error ?? 'failed'}`);
    return msg.result;
  }

  async exec(steps) {
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      try { results.push(await this.call('engine.execute', { command: steps[i].id, params: steps[i].params ?? {} })); } catch (e) {
        throw new EngineError(`step ${i} (${steps[i].id}) failed: ${e.message}`, { completed: i });
      }
    }
    return { completed: steps.length, results };
  }

  newDoc(width, height, background = 'transparent') { return this.call('doc.new', { width, height, background }); }
  openFile(p) { return this.call('doc.open', { path: path.resolve(p) }); }
  place(p) { return this.call('doc.place', { path: path.resolve(p) }); }
  save(p) { return this.call('doc.save', { path: path.resolve(p) }); }
  export(p) { return this.render(p); }
  render(p) { return this.call('doc.render', { path: path.resolve(p) }); }
  inspect() { return this.call('doc.inspect', {}); }
  async layerNames() { return layerNamesOf(await this.inspect()); }
  close() { return closeChild(this.child); }
}
