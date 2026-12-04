// Unit tests for the service (one engine session per asset), with fake sessions standing in for the engines.
// The real engines are covered by tests/integration and tests/e2e.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CraftService } from '../../src/service.mjs';
import { STAGES } from '../../src/job.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class FakeSession {
  static all = [];
  constructor(opts, delay) { this.opts = opts; this.delay = delay; this.calls = []; this.closed = false; this.nextLayer = 10; FakeSession.all.push(this); }
  async #rec(name, arg) { this.calls.push({ name, arg, t0: Date.now() }); if (this.delay) await sleep(this.delay); this.calls.at(-1).t1 = Date.now(); }
  async newDoc(w, h) { await this.#rec('newDoc', [w, h]); }
  async openFile(p) { await this.#rec('openFile', p); }
  async exec(steps) { await this.#rec('exec', steps); return { completed: steps.length, results: [] }; }
  async runScript(file, args) { await this.#rec('runScript', { file, args }); return { ok: true }; }
  async #write(name, p) { await this.#rec(name, p); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, name); return { path: p }; }
  save(p) { return this.#write('save', p); }
  export(p) { return this.#write('export', p); }
  render(p) { return this.#write('render', p); }
  async place(p) { await this.#rec('place', p); return { layer: this.nextLayer++, smartObject: true }; }
  async layerNames() { return []; }
  async inspect() { await this.#rec('inspect'); return { layers: [{ id: 1, name: 'Layer 1' }] }; }
  async close() { this.closed = true; this.calls.push({ name: 'close' }); }
}

let root; let svc;
const make = (o = {}) => new CraftService({ jobsRoot: root, concurrency: o.concurrency ?? 4, maxSessions: o.maxSessions ?? 8, startSession: async (opts) => new FakeSession(opts, o.delay ?? 0) });

beforeEach(async () => {
  FakeSession.all = [];
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-svc-'));
  svc = make();
});

const job = (n = 'j1') => path.join(root, n);

async function setup(s = svc, assets = [['bg', 'vector'], ['char', 'vector'], ['fx', 'raster']]) {
  await s.jobCreate({ job_dir: job(), width: 800, height: 600 });
  for (const [id, app] of assets) await s.assetOpen({ job_dir: job(), asset: id, app, owner: `creator-${id}` });
}

test('a job must live inside the jobs root', async () => {
  await assert.rejects(svc.jobCreate({ job_dir: path.join(root, '..', 'escape'), width: 10, height: 10 }), /outside/);
});

test('each asset gets its own engine session, rooted in its own folder', async () => {
  await setup();
  assert.equal(FakeSession.all.length, 3);
  const roots = FakeSession.all.map((s) => s.opts.root);
  assert.deepEqual(roots, ['bg', 'char', 'fx'].map((a) => path.join(job(), 'assets', a)));
  assert.equal(FakeSession.all[0].opts.app, 'vector');
  assert.deepEqual(FakeSession.all[2].opts.readRoots, [path.join(job(), 'assets'), path.join(job(), 'library')], 'raster can read exports and the library, never concepts');
  assert.deepEqual(FakeSession.all[0].calls[0], { ...FakeSession.all[0].calls[0], name: 'newDoc', arg: [800, 600] });
});

test('different assets run in parallel; one asset runs its calls in order', async () => {
  svc = make({ delay: 40 });
  await setup(svc);
  const steps = [{ id: 'shape.ellipse', params: { x: 0, y: 0, width: 5, height: 5 } }];
  const t0 = Date.now();
  await Promise.all([
    svc.assetExec({ job_dir: job(), asset: 'bg', steps }),
    svc.assetExec({ job_dir: job(), asset: 'char', steps }),
    svc.assetExec({ job_dir: job(), asset: 'fx', steps }),
    svc.assetExec({ job_dir: job(), asset: 'bg', steps }),
  ]);
  const ms = Date.now() - t0;
  assert.ok(ms < 140, `three assets overlapped (${ms} ms for 4 calls of 40 ms)`);
  const bg = FakeSession.all[0].calls.filter((c) => c.name === 'exec');
  assert.ok(bg[0].t1 <= bg[1].t0, 'the same asset never runs two calls at once');
});

test('the guard runs before the engine: a traced command never reaches the session', async () => {
  await setup();
  await assert.rejects(svc.assetExec({ job_dir: job(), asset: 'bg', steps: [{ id: 'object.imageTrace.make', params: {} }] }), /tracing/);
  await assert.rejects(svc.assetExec({ job_dir: job(), asset: 'bg', steps: [{ id: 'document.export', params: { path: '../char/export/x.svg' } }] }), /outside/);
  assert.equal(FakeSession.all[0].calls.filter((c) => c.name === 'exec').length, 0);
});

test('unknown assets and jobs give clear errors', async () => {
  await setup();
  await assert.rejects(svc.assetExec({ job_dir: job(), asset: 'ghost', steps: [{ id: 'path.close' }] }), /no asset "ghost"/);
  await assert.rejects(svc.assetExec({ job_dir: job('nope'), asset: 'bg', steps: [{ id: 'path.close' }] }), /no job/);
});

test('macros: vector macros run as scripts on vector assets, raster recipes on raster assets', async () => {
  await setup();
  await svc.assetMacro({ job_dir: job(), asset: 'bg', macro: 'tapered-stroke', args: { points: [[0, 0], [5, 5]], width: 2 } });
  assert.match(FakeSession.all[0].calls.at(-1).arg.file, /tapered-stroke\.js$/);
  await svc.assetMacro({ job_dir: job(), asset: 'fx', macro: 'color-grade', args: { vibrance: 5 } });
  assert.equal(FakeSession.all[2].calls.at(-1).arg[0].id, 'layer.newAdjustmentLayer.curves');
  await assert.rejects(svc.assetMacro({ job_dir: job(), asset: 'bg', macro: 'color-grade', args: {} }), /raster/);
  await assert.rejects(svc.assetMacro({ job_dir: job(), asset: 'fx', macro: 'scatter', args: {} }), /vector/);
  await assert.rejects(svc.assetMacro({ job_dir: job(), asset: 'bg', macro: 'nope', args: {} }), /unknown macro/);
});

test('placing: raster assets only, from exports or the library, never the concept', async () => {
  await setup();
  await svc.assetPreview({ job_dir: job(), asset: 'char' });
  const r = await svc.assetPlace({ job_dir: job(), asset: 'fx', file: 'assets/char/export/char.svg' });
  assert.equal(r.smartObject, true);
  await fs.writeFile(path.join(job(), 'concepts', 'concept.png'), 'x');
  await assert.rejects(svc.assetPlace({ job_dir: job(), asset: 'fx', file: 'concepts/concept.png' }), /reference only/);
  await assert.rejects(svc.assetPlace({ job_dir: job(), asset: 'bg', file: 'assets/char/export/char.svg' }), /raster/);
  await assert.rejects(svc.assetPlace({ job_dir: job(), asset: 'fx', file: 'assets/bg/export/missing.svg' }), /not found/);
});

test('preview and checkpoint write the export, a PNG and the native file where expected', async () => {
  await setup();
  const p = await svc.assetPreview({ job_dir: job(), asset: 'bg' });
  assert.equal(p.png, path.join(job(), 'assets/bg/export/bg.png'));
  assert.equal(p.export, path.join(job(), 'assets/bg/export/bg.svg'));
  const fx = await svc.assetPreview({ job_dir: job(), asset: 'fx' });
  assert.equal(fx.export, path.join(job(), 'assets/fx/export/fx.psd'));
  const c = await svc.assetCheckpoint({ job_dir: job(), asset: 'bg', stage: 'sketch' });
  assert.equal(c.run, 1);
  assert.ok(c.png.endsWith(path.join('checkpoints', 'sketch', 'run-1', 'bg-sketch.png')));
  assert.ok(c.native.endsWith('bg-sketch.vectorcraft'));
  await assert.rejects(svc.assetCheckpoint({ job_dir: job(), asset: 'bg', stage: 'polish' }), /stage/);
});

test('sessions above the cap: the least recently used idle one is saved and closed, then reopened on demand', async () => {
  svc = make({ maxSessions: 2 });
  await svc.jobCreate({ job_dir: job(), width: 100, height: 100 });
  await svc.assetOpen({ job_dir: job(), asset: 'a', app: 'vector', owner: 'x' });
  await svc.assetOpen({ job_dir: job(), asset: 'b', app: 'vector', owner: 'x' });
  await svc.assetOpen({ job_dir: job(), asset: 'c', app: 'vector', owner: 'x' });
  const [a] = FakeSession.all;
  assert.equal(a.closed, true, 'a was evicted');
  assert.ok(a.calls.some((c) => c.name === 'save' && c.arg.endsWith(path.join('work', 'a.vectorcraft'))), 'a was saved first');
  assert.equal(svc.poolStats().openSessions, 2);
  await svc.assetExec({ job_dir: job(), asset: 'a', steps: [{ id: 'path.close' }] });
  const reopened = FakeSession.all[3];
  assert.equal(reopened.calls[0].name, 'openFile', 'a resumed from its work file');
});

test('reopening an existing asset resumes it instead of failing', async () => {
  await setup();
  const r = await svc.assetOpen({ job_dir: job(), asset: 'bg', app: 'vector', owner: 'creator-bg' });
  assert.equal(r.resumed, true);
  await assert.rejects(svc.assetOpen({ job_dir: job(), asset: 'bg', app: 'raster', owner: 'creator-bg' }), /vector/);
});

test('final assembly waits for every stage of every asset to pass; draft does not, and says so', async () => {
  await setup();
  await assert.rejects(svc.jobAssemble({ job_dir: job() }), /not ready.*bg \/ sketch/s);
  const d = await svc.jobAssemble({ job_dir: job(), draft: true });
  assert.equal(d.draft, true);
  assert.match(d.psd, /draft-artwork\.psd$/);
  assert.deepEqual(d.layers.map((l) => l.asset), ['bg', 'char', 'fx'], 'placed bottom to top in z order');
  const asm = FakeSession.all.at(-1);
  assert.deepEqual(asm.calls.filter((c) => c.name === 'place').map((c) => path.basename(c.arg)), ['bg.svg', 'char.svg', 'fx.psd']);
  assert.ok(asm.calls.some((c) => c.name === 'exec' && c.arg[0].id === 'layer.delete' && c.arg[0].params.layer === 1), 'the empty base layer is removed');
  assert.equal(asm.closed, true, 'the assembler session is closed afterwards');

  for (const a of ['bg', 'char', 'fx']) for (const s of STAGES) {
    await svc.assetCheckpoint({ job_dir: job(), asset: a, stage: s });
    await svc.assetVerdict({ job_dir: job(), asset: a, stage: s, verifier: 'verifier-1', pass: true, defects: [] });
  }
  const f = await svc.jobAssemble({ job_dir: job() });
  assert.equal(f.draft, false);
  assert.match(f.psd, /output[\\/]artwork\.psd$/);
});

test('status reports readiness, sessions and pool counters', async () => {
  await setup();
  const s = await svc.jobStatus({ job_dir: job() });
  assert.equal(s.ready, false);
  assert.equal(s.assets.length, 3);
  assert.equal(s.assets[0].open, true);
  assert.equal(svc.poolStats().concurrency, 4);
});

test('shutdown closes every open session', async () => {
  await setup();
  await svc.shutdown();
  assert.ok(FakeSession.all.every((s) => s.closed));
});
