// E2E: the real MCP server + the real engines, as agents would use them.
//   1. Six "agents" draw the six assets of one 1920x1080 artwork AT THE SAME TIME, each through all seven
//      stages with checkpoints and independent verdicts, then the job is assembled into one layered PSD.
//   2. The production rules hold over the MCP boundary (concept, tracing, self-verification, escape).
//   3. The same workload with one worker, to measure what parallel buys. Results go to artifacts/qa/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { findClis } from '../../src/config.mjs';
import { startServer } from './mcp-client.mjs';
import { ASSETS, W, H, drawAsset } from './workload.mjs';

const run = promisify(execFile);
const clis = findClis();
const skip = !clis.vectorcraft || !clis.photocraft ? 'PhotoCraft/VectorCraft not installed' : false;
const ARTIFACTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'artifacts', 'qa');
const WEIGHT = Number(process.env.E2E_WEIGHT) || 3;
let root; let server;
const timings = {};

before(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-e2e-')); });
after(async () => { await server?.stop(); });

test('six agents draw one artwork in parallel and it assembles into one layered PSD', { skip, timeout: 900_000 }, async () => {
  server = await startServer({ jobsRoot: root });
  const job = path.join(root, 'parallel');
  await server.call('job_create', { job_dir: job, width: W, height: H, title: 'E2E parallel scene' });
  const t0 = performance.now();
  await Promise.all(ASSETS.map((spec) => drawAsset(server.call, job, spec, { weight: WEIGHT })));
  timings.parallelDrawMs = Math.round(performance.now() - t0);
  const stats = await server.call('pool_stats');
  assert.ok(stats.peak >= 4, `calls overlapped (peak ${stats.peak})`);
  assert.equal(stats.failed, 0);

  const status = await server.call('job_status', { job_dir: job });
  assert.equal(status.ready, true, JSON.stringify(status.missing.slice(0, 3)));

  const t1 = performance.now();
  const out = await server.call('job_assemble', { job_dir: job });
  timings.assembleMs = Math.round(performance.now() - t1);
  assert.equal(out.draft, false);
  assert.deepEqual(out.layers.map((l) => l.asset), ASSETS.map((a) => a.asset));
  const png = await fs.stat(out.png);
  assert.ok(png.size > 10_000, 'assembled PNG has content');
  const { stdout } = await run(clis.photocraft, ['info', out.psd], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  const info = JSON.parse(stdout);
  const names = (info.layers ?? []).map((l) => l.name);
  for (const a of ASSETS) assert.ok(names.includes(a.asset), `${a.asset} layer in the PSD (${names.join(', ')})`);
  assert.equal(names.length, ASSETS.length, `only the asset layers, no empty base layer (${names.join(', ')})`);
  assert.equal(info.width, W); assert.equal(info.height, H);
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await fs.copyFile(out.png, path.join(ARTIFACTS, 'e2e-parallel-artwork.png'));
  timings.stats = stats;
  timings.layers = names;
});

test('production rules hold across the MCP boundary', { skip, timeout: 120_000 }, async () => {
  const job = path.join(root, 'parallel');
  await fs.writeFile(path.join(job, 'concepts', 'concept-v1.png'), 'not really a png');
  await assert.rejects(server.call('asset_place', { job_dir: job, asset: 'glow', file: 'concepts/concept-v1.png' }), /reference only/);
  await assert.rejects(server.call('asset_exec', { job_dir: job, asset: 'city', steps: [{ id: 'object.imageTrace.make', params: {} }] }), /tracing/);
  await assert.rejects(server.call('asset_exec', { job_dir: job, asset: 'city', steps: [{ id: 'document.export', params: { path: '../sky/export/sky.svg' } }] }), /outside/);
  await assert.rejects(server.call('asset_exec', { job_dir: job, asset: 'city', steps: [{ id: 'script.run', params: { source: 'vc.run("object.imageTrace.make",{})' } }] }), /raw scripts/);
  await server.call('asset_checkpoint', { job_dir: job, asset: 'title', stage: 'effects' });
  await assert.rejects(server.call('asset_verdict', { job_dir: job, asset: 'title', stage: 'effects', verifier: 'creator-title', pass: true, defects: [] }), /independent/);
  await assert.rejects(server.call('job_create', { job_dir: path.join(root, '..', 'outside'), width: 10, height: 10 }), /outside/);
  // a new checkpoint without a verdict blocks final assembly again
  await assert.rejects(server.call('job_assemble', { job_dir: job }), /title \/ effects/);
  await server.stop(); server = null;
});

test('the same workload with one worker, for comparison', { skip, timeout: 1_800_000 }, async () => {
  const one = await startServer({ jobsRoot: root, concurrency: 1 });
  try {
    const job = path.join(root, 'sequential');
    await one.call('job_create', { job_dir: job, width: W, height: H });
    const t0 = performance.now();
    await Promise.all(ASSETS.map((spec) => drawAsset(one.call, job, spec, { weight: WEIGHT })));
    timings.oneWorkerDrawMs = Math.round(performance.now() - t0);
  } finally { await one.stop(); }
  timings.speedup = Number((timings.oneWorkerDrawMs / timings.parallelDrawMs).toFixed(2));
  timings.weight = WEIGHT;
  timings.cpus = os.availableParallelism?.() ?? os.cpus().length;
  timings.at = new Date().toISOString();
  await fs.mkdir(ARTIFACTS, { recursive: true });
  await fs.writeFile(path.join(ARTIFACTS, 'e2e-bench.json'), JSON.stringify(timings, null, 2));
  process.stdout.write(`# bench: parallel ${timings.parallelDrawMs} ms, one worker ${timings.oneWorkerDrawMs} ms, speedup ${timings.speedup}x, assemble ${timings.assembleMs} ms\n`);
  assert.ok(timings.speedup > 1.5, `parallel should be clearly faster (got ${timings.speedup}x)`);
});
