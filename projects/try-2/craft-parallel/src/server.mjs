// craft-parallel MCP server (stdio, no dependencies).
// Many agents draw ONE artwork at the same time: each asset gets its own PhotoCraft / VectorCraft engine process,
// calls for different assets run in parallel, and the studio's production rules are enforced in code.
//
// Usage: node bin/craft-parallel.mjs --jobs-root <folder> [--concurrency N] [--max-sessions N]
import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CraftService } from './service.mjs';
import { findClis, defaultConcurrency } from './config.mjs';
import { macroList } from './macros/index.mjs';
import { STAGES } from './job.mjs';

const VERSION = '0.1.0';
const run = promisify(execFile);

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--jobs-root') o.jobsRoot = argv[++i];
    else if (k === '--concurrency') o.concurrency = Number(argv[++i]);
    else if (k === '--max-sessions') o.maxSessions = Number(argv[++i]);
  }
  return o;
}

const STEP = { type: 'object', properties: { id: { type: 'string', description: 'engine command id (find ids with commands_find)' }, params: { type: 'object' } }, required: ['id'], additionalProperties: false };
const JOB = { job_dir: { type: 'string', description: 'the job folder (inside the jobs root)' } };
const ASSET = { ...JOB, asset: { type: 'string', description: 'asset id: lowercase slug, e.g. background, character, title' } };
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });

export const TOOLS = [
  { name: 'job_create', description: 'Create a job folder: canvas size and the standard layout (brief, concepts = reference only, library, assets, output).', inputSchema: obj({ ...JOB, width: { type: 'integer' }, height: { type: 'integer' }, title: { type: 'string' } }, ['job_dir', 'width', 'height']) },
  { name: 'asset_open', description: 'Register an asset (or resume it) and start its own engine session. app "vector" = VectorCraft (points, y down), "raster" = PhotoCraft (pixels). owner = the creating agent\'s name; it may not verify its own stages. z = stacking order in the final assembly (0 = bottom).', inputSchema: obj({ ...ASSET, app: { enum: ['vector', 'raster'] }, owner: { type: 'string' }, z: { type: 'number' } }, ['job_dir', 'asset', 'app', 'owner']) },
  { name: 'asset_exec', description: 'Run engine commands, in order, in this asset\'s own document. Runs in parallel with other assets. Tracing, AI generation, UI driving, plug-in installs, raw scripts and file placement are refused; every path stays inside the asset\'s folder (relative paths resolve there).', inputSchema: obj({ ...ASSET, steps: { type: 'array', items: STEP, minItems: 1 } }, ['job_dir', 'asset', 'steps']) },
  { name: 'asset_macro', description: 'Run one of our drawing macros on the asset (see macro_list): tapered-stroke, organic-shape, scatter, stage-layers (vector); stage-groups, color-grade, rim-glow (raster).', inputSchema: obj({ ...ASSET, macro: { type: 'string' }, args: { type: 'object' } }, ['job_dir', 'asset', 'macro']) },
  { name: 'asset_place', description: 'Raster assets: place another asset\'s export (assets/<id>/export/...) or a licensed library file (library/...) as a Smart Object. The concept is never placeable.', inputSchema: obj({ ...ASSET, file: { type: 'string', description: 'path relative to the job folder' } }, ['job_dir', 'asset', 'file']) },
  { name: 'asset_preview', description: 'Export the asset (vector: SVG, raster: PSD) plus a PNG you can Read, and save its work file. Look at the PNG after every change.', inputSchema: obj(ASSET, ['job_dir', 'asset']) },
  { name: 'asset_checkpoint', description: `Save a stage checkpoint (native file + PNG) for verification. Stages: ${STAGES.join(', ')}.`, inputSchema: obj({ ...ASSET, stage: { enum: STAGES } }, ['job_dir', 'asset', 'stage']) },
  { name: 'asset_verdict', description: 'Record an INDEPENDENT verifier\'s verdict on the latest checkpoint of a stage. The asset\'s owner cannot verify it. A pass is refused while any critical or major defect is listed. Defects: {severity: critical|major|minor|nit, region, problem, expected, fix}.', inputSchema: obj({ ...ASSET, stage: { enum: STAGES }, verifier: { type: 'string' }, pass: { type: 'boolean' }, defects: { type: 'array', items: { type: 'object' } } }, ['job_dir', 'asset', 'stage', 'verifier', 'pass']) },
  { name: 'asset_close', description: 'Save the asset\'s work file and close its engine session (it reopens on the next call).', inputSchema: obj(ASSET, ['job_dir', 'asset']) },
  { name: 'job_status', description: 'Assets, stages passed, open sessions and what is still missing before final assembly.', inputSchema: obj(JOB, ['job_dir']) },
  { name: 'job_assemble', description: 'Assemble every asset, in z order, as named Smart Object layers in one layered PSD + PNG (output/artwork.*). Refused until every stage of every asset has passed; draft: true writes output/draft-artwork.* marked as a draft.', inputSchema: obj({ ...JOB, draft: { type: 'boolean' } }, ['job_dir']) },
  { name: 'macro_list', description: 'Our drawing macros with their arguments.', inputSchema: obj({}, []) },
  { name: 'commands_find', description: 'Search the engine command catalogue (ids and parameters) before guessing a command.', inputSchema: obj({ app: { enum: ['vector', 'raster'] }, filter: { type: 'string', description: 'text in the id or label, e.g. "gradient", "layer.new"' }, limit: { type: 'integer' } }, ['app', 'filter']) },
  { name: 'pool_stats', description: 'Worker pool counters: concurrency, active, queued, peak, completed, failed, open sessions.', inputSchema: obj({}, []) },
];

const catalogue = {};
async function commandsFind(clis, { app, filter, limit = 25 }) {
  const cli = app === 'vector' ? clis.vectorcraft : clis.photocraft;
  if (!cli) throw new Error(`${app} engine not installed`);
  if (!catalogue[app]) {
    const { stdout } = await run(cli, app === 'vector' ? ['commands'] : ['commands', '--json'], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    catalogue[app] = JSON.parse(stdout).map((c) => ({ id: c.id, label: c.label, params: typeof c.params === 'string' ? c.params : JSON.stringify(c.params) }));
  }
  const f = String(filter).toLowerCase();
  const hits = catalogue[app].filter((c) => c.id.toLowerCase().includes(f) || String(c.label ?? '').toLowerCase().includes(f));
  return { total: hits.length, commands: hits.slice(0, Math.min(Math.max(1, limit), 100)).map((c) => ({ ...c, params: c.params.slice(0, 1200) })) };
}

export function createDispatcher(service, clis) {
  const table = {
    job_create: (a) => service.jobCreate(a),
    asset_open: (a) => service.assetOpen(a),
    asset_exec: (a) => service.assetExec(a),
    asset_macro: (a) => service.assetMacro(a),
    asset_place: (a) => service.assetPlace(a),
    asset_preview: (a) => service.assetPreview(a),
    asset_checkpoint: (a) => service.assetCheckpoint(a),
    asset_verdict: (a) => service.assetVerdict(a),
    asset_close: (a) => service.assetClose(a),
    job_status: (a) => service.jobStatus(a),
    job_assemble: (a) => service.jobAssemble(a),
    macro_list: () => macroList(),
    commands_find: (a) => commandsFind(clis, a),
    pool_stats: () => service.poolStats(),
  };
  return async function handle(msg) {
    const { id, method, params } = msg;
    if (method === 'initialize') {
      return { jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'craft-parallel', version: VERSION }, instructions: 'One engine session per asset: give every agent its own asset ids and they can draw at the same time. Start with job_create, then asset_open per asset. Draw with asset_exec / asset_macro, look with asset_preview, checkpoint each of the seven stages, get an independent asset_verdict, then job_assemble.' } };
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (method === 'tools/call') {
      const fn = table[params?.name];
      if (!fn) return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `unknown tool ${params?.name}` }] } };
      try {
        const value = await fn(params.arguments ?? {});
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value, null, 1) }] } };
      } catch (e) {
        return { jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `${e.name === 'GuardError' ? 'Refused by production rules: ' : ''}${e.message}` }] } };
      }
    }
    if (id === undefined) return null; // notification
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
  };
}

export async function main() {
  const o = args(process.argv.slice(2));
  if (!o.jobsRoot) { process.stderr.write('usage: craft-parallel --jobs-root <folder> [--concurrency N] [--max-sessions N]\n'); process.exit(2); }
  const clis = findClis();
  const service = new CraftService({ jobsRoot: o.jobsRoot, clis, concurrency: o.concurrency || defaultConcurrency(), maxSessions: o.maxSessions || 12 });
  const handle = createDispatcher(service, clis);
  process.stderr.write(`craft-parallel ${VERSION}: jobs root ${service.jobsRoot}, concurrency ${service.poolStats().concurrency}, max sessions ${service.maxSessions}, PhotoCraft ${clis.photocraft ? 'found' : 'MISSING'}, VectorCraft ${clis.vectorcraft ? 'found' : 'MISSING'}\n`);
  const write = (obj) => { if (obj) process.stdout.write(JSON.stringify(obj) + '\n'); };
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    let msg; try { msg = JSON.parse(line); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); return; }
    // Not awaited: every request runs as soon as it arrives, so agents' calls overlap.
    handle(msg).then(write, (e) => write({ jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32603, message: e.message } }));
  });
  let closing = false;
  const stop = async () => { if (closing) return; closing = true; await service.shutdown(); process.exit(0); };
  rl.on('close', stop);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

