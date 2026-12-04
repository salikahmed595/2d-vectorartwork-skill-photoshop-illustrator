/**
 * craft-parallel service: the logic behind the MCP tools.
 *
 * Why it exists: the stock photocraft / vectorcraft MCP servers each hold ONE open document per process, and every
 * agent in a Claude Code session shares that one process — so two agents drawing at once overwrite each other.
 * Here every asset (background, character, title…) gets its OWN engine process, confined to its own folder, so
 * many agents can draw different assets at the same time. Calls for one asset run in order; calls for different
 * assets run side by side, up to `concurrency` at once. At most `maxSessions` processes stay open; the least
 * recently used idle one is saved to its work file and closed, and reopened from it when it is needed again.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Job } from './job.mjs';
import { Scheduler } from './pool.mjs';
import { checkSteps, checkPlacement, resolveInside, GuardError } from './guard.mjs';
import { VECTOR_MACROS, RASTER_MACROS, rasterSteps, macroList } from './macros/index.mjs';
import { VectorCraftSession, PhotoCraftSession } from './sessions.mjs';

const NATIVE = { vector: 'vectorcraft', raster: 'pcraft' };
const EXPORT = { vector: 'svg', raster: 'psd' };
const exists = (p) => fs.stat(p).then(() => true, () => false);

export class CraftService {
  #jobs = new Map(); // dir -> Job
  #open = new Map(); // key -> {session, app, jobDir, asset, lastUsed}
  #lifecycle = Promise.resolve();

  constructor({ jobsRoot, clis = {}, concurrency = 4, maxSessions = 8, startSession } = {}) {
    if (!jobsRoot) throw new Error('jobsRoot is required');
    if (!Number.isInteger(maxSessions) || maxSessions < 1) throw new RangeError('maxSessions must be a whole number >= 1');
    this.jobsRoot = path.resolve(jobsRoot);
    this.maxSessions = maxSessions;
    this.scheduler = new Scheduler({ concurrency });
    this.startSession = startSession ?? (({ app, root, readRoots }) => {
      const cli = app === 'vector' ? clis.vectorcraft : clis.photocraft;
      if (!cli) throw new Error(`${app === 'vector' ? 'VectorCraft' : 'PhotoCraft'} is not installed (set CRAFT_${app === 'vector' ? 'VECTORCRAFT' : 'PHOTOCRAFT'}_CLI)`);
      return (app === 'vector' ? VectorCraftSession : PhotoCraftSession).start({ cli, root, readRoots });
    });
  }

  // ---------- helpers ----------
  #jobDir(dir) {
    if (typeof dir !== 'string' || !dir.trim()) throw new GuardError('job_dir is required');
    const abs = resolveInside(this.jobsRoot, dir);
    if (abs === this.jobsRoot) throw new GuardError('job_dir must be a folder inside the jobs root, not the root itself');
    return abs;
  }

  async #job(dir) {
    const abs = this.#jobDir(dir);
    let j = this.#jobs.get(abs);
    if (!j) {
      if (!(await exists(Job.file(abs)))) throw new Error(`no job at ${abs}: create it with job_create`);
      j = await Job.load(abs);
      this.#jobs.set(abs, j);
    }
    return j;
  }

  #key(job, asset) { return `${job.dir}|${asset}`; }
  #paths(job, asset, app) {
    const dir = job.assetDir(asset);
    return {
      dir,
      work: path.join(dir, 'work', `${asset}.${NATIVE[app]}`),
      export: path.join(dir, 'export', `${asset}.${EXPORT[app]}`),
      png: path.join(dir, 'export', `${asset}.png`),
    };
  }

  /** Serialise open/evict decisions (cheap, never waits on drawing work). */
  #locked(fn) {
    const run = this.#lifecycle.then(fn);
    this.#lifecycle = run.catch(() => {});
    return run;
  }

  async #saveClose(entry) {
    const { work } = this.#paths(this.#jobs.get(entry.jobDir), entry.asset, entry.app);
    try { await entry.session.save(work); } finally { await entry.session.close(); }
  }

  /** The asset's session, started (or resumed from its work file) if needed. Call inside the asset's queue. */
  async #session(job, asset) {
    const a = job.asset(asset);
    const key = this.#key(job, asset);
    const hit = this.#open.get(key);
    if (hit) { hit.lastUsed = performance.now(); return hit.session; }
    return this.#locked(async () => {
      const again = this.#open.get(key);
      if (again) return again.session;
      while (this.#open.size >= this.maxSessions) {
        const idle = [...this.#open.entries()].filter(([k]) => k !== key && this.scheduler.isIdle(k)).sort((x, y) => x[1].lastUsed - y[1].lastUsed);
        if (!idle.length) throw new Error(`all ${this.maxSessions} engine sessions are busy; wait, close an asset, or start the server with a higher --max-sessions`);
        const [vk, ventry] = idle[0];
        this.#open.delete(vk);
        await this.scheduler.runSerial(vk, () => this.#saveClose(ventry));
      }
      const p = this.#paths(job, asset, a.app);
      const readRoots = a.app === 'raster' ? [path.join(job.dir, 'assets'), path.join(job.dir, 'library')] : [];
      const session = await this.startSession({ app: a.app, root: p.dir, readRoots });
      try {
        if (await exists(p.work)) await session.openFile(p.work);
        else await session.newDoc(job.data.width, job.data.height);
      } catch (e) { await session.close(); throw e; }
      this.#open.set(key, { session, app: a.app, jobDir: job.dir, asset, lastUsed: performance.now() });
      return session;
    });
  }

  #onAsset(job, asset, fn) {
    job.asset(asset); // throws for an unknown asset before queueing
    return this.scheduler.run(this.#key(job, asset), async () => fn(await this.#session(job, asset), job.asset(asset)));
  }

  // ---------- tools ----------
  async jobCreate({ job_dir, width, height, title }) {
    const abs = this.#jobDir(job_dir);
    const j = await Job.create(abs, { width, height, title });
    this.#jobs.set(abs, j);
    return { job_dir: abs, width, height, folders: ['brief', 'concepts (reference only)', 'library', 'assets', 'output'] };
  }

  async assetOpen({ job_dir, asset, app, owner, z }) {
    const job = await this.#job(job_dir);
    let resumed = false;
    if (job.data.assets[asset]) {
      if (job.data.assets[asset].app !== app) throw new Error(`asset "${asset}" is a ${job.data.assets[asset].app} asset`);
      resumed = true;
    } else {
      await job.addAsset(asset, { app, owner, z });
    }
    await this.#onAsset(job, asset, async () => {});
    return { asset, app, resumed, folder: job.assetDir(asset), canvas: [job.data.width, job.data.height] };
  }

  async assetExec({ job_dir, asset, steps }) {
    const job = await this.#job(job_dir);
    job.asset(asset); // unknown asset: clear error before the guard
    checkSteps(steps, { root: job.assetDir(asset) });
    return this.#onAsset(job, asset, (s) => s.exec(steps));
  }

  async assetMacro({ job_dir, asset, macro, args = {} }) {
    const job = await this.#job(job_dir);
    const a = job.asset(asset);
    const vm = VECTOR_MACROS[macro]; const rm = RASTER_MACROS[macro];
    if (!vm && !rm) throw new Error(`unknown macro "${macro}"; macros: ${macroList().map((m) => m.name).join(', ')}`);
    if (vm && a.app !== 'vector') throw new Error(`"${macro}" is a vector macro; "${asset}" is a raster asset`);
    if (rm && a.app !== 'raster') throw new Error(`"${macro}" is a raster macro; "${asset}" is a vector asset`);
    if (vm) return this.#onAsset(job, asset, (s) => s.runScript(vm.file, args));
    const steps = checkSteps(rasterSteps(macro, args), { root: job.assetDir(asset) });
    return this.#onAsset(job, asset, (s) => s.exec(steps));
  }

  async assetPlace({ job_dir, asset, file }) {
    const job = await this.#job(job_dir);
    if (job.asset(asset).app !== 'raster') throw new Error(`placing is for raster assets; "${asset}" is a vector asset`);
    const abs = checkPlacement(job.dir, file);
    if (!(await exists(abs))) throw new Error(`${file} not found (export the source asset first with asset_preview)`);
    return this.#onAsset(job, asset, (s) => s.place(abs));
  }

  async assetPreview({ job_dir, asset }) {
    const job = await this.#job(job_dir);
    return this.#onAsset(job, asset, async (s, a) => {
      const p = this.#paths(job, asset, a.app);
      if (a.app === 'vector') { await s.export(p.export); await s.export(p.png); } else { await s.save(p.export); await s.render(p.png); }
      await s.save(p.work);
      return { png: p.png, export: p.export, work: p.work };
    });
  }

  async assetCheckpoint({ job_dir, asset, stage }) {
    const job = await this.#job(job_dir);
    const a = job.asset(asset);
    return this.#onAsset(job, asset, async (s) => {
      const c = await job.nextCheckpoint(asset, stage);
      const native = path.join(c.dir, `${asset}-${stage}.${NATIVE[a.app]}`);
      const png = path.join(c.dir, `${asset}-${stage}.png`);
      await s.save(native);
      if (a.app === 'vector') await s.export(png); else await s.render(png);
      return { ...c, native, png, next: 'An independent verifier inspects the PNG (full and zoomed) and records asset_verdict.' };
    });
  }

  async assetVerdict({ job_dir, asset, stage, verifier, pass, defects }) {
    const job = await this.#job(job_dir);
    return job.recordVerdict(asset, stage, { verifier, pass, defects });
  }

  async assetClose({ job_dir, asset }) {
    const job = await this.#job(job_dir);
    const key = this.#key(job, asset);
    return this.scheduler.runSerial(key, async () => {
      const e = this.#open.get(key);
      if (!e) return { asset, closed: false, note: 'was not open' };
      this.#open.delete(key);
      await this.#saveClose(e);
      return { asset, closed: true, work: this.#paths(job, asset, e.app).work };
    });
  }

  async jobStatus({ job_dir }) {
    const job = await this.#job(job_dir);
    const r = job.readiness();
    return {
      job_dir: job.dir, canvas: [job.data.width, job.data.height], ready: r.ready, missing: r.missing,
      assets: r.assets.map((id) => {
        const a = job.data.assets[id];
        return { asset: id, app: a.app, z: a.z, owner: a.owner, open: this.#open.has(this.#key(job, id)), stages: Object.fromEntries(Object.entries(a.stages).map(([s, v]) => [s, { runs: v.runs, pass: v.verdict?.pass ?? null }])) };
      }),
      pool: this.poolStats(),
    };
  }

  async jobAssemble({ job_dir, draft = false }) {
    const job = await this.#job(job_dir);
    const r = job.readiness();
    if (!draft && !r.ready) {
      const list = r.missing.slice(0, 12).map((m) => `${m.asset} / ${m.stage} (${m.reason})`).join('; ');
      throw new Error(`not ready for final assembly: ${list}${r.missing.length > 12 ? ` … and ${r.missing.length - 12} more` : ''}. Use draft: true for a marked draft.`);
    }
    if (!r.assets.length) throw new Error('the job has no assets');
    // Fresh exports of every asset, in parallel (each in its own queue).
    await Promise.all(r.assets.map((id) => this.#open.has(this.#key(job, id)) ? this.assetPreview({ job_dir: job.dir, asset: id }) : null));
    const files = [];
    for (const id of r.assets) {
      const p = this.#paths(job, id, job.data.assets[id].app);
      if (!(await exists(p.export))) throw new Error(`asset "${id}" has no export yet: run asset_preview on it`);
      files.push({ asset: id, file: p.export });
    }
    const outDir = path.join(job.dir, 'output');
    const base = draft ? 'draft-artwork' : 'artwork';
    const asm = await this.startSession({ app: 'raster', root: outDir, readRoots: [path.join(job.dir, 'assets')] });
    try {
      await asm.newDoc(job.data.width, job.data.height);
      const baseLayer = (await asm.inspect())?.layers?.[0]?.id; // the empty layer a new document starts with
      const layers = [];
      for (const f of files) {
        const placed = await asm.place(f.file);
        await asm.exec([{ id: 'layer.setProps', params: { layer: placed.layer, name: f.asset } }]);
        layers.push({ asset: f.asset, layer: placed.layer, source: path.basename(f.file) });
      }
      if (Number.isInteger(baseLayer)) await asm.exec([{ id: 'layer.delete', params: { layer: baseLayer } }]);
      const psd = path.join(outDir, `${base}.psd`); const png = path.join(outDir, `${base}.png`);
      await asm.save(psd); await asm.render(png);
      return { draft, psd, png, layers, note: draft ? 'DRAFT: not every stage of every asset has passed verification.' : 'All asset stages passed verification. Next: final QA and the designer\'s final approval.' };
    } finally { await asm.close(); }
  }

  poolStats() { return { ...this.scheduler.stats(), openSessions: this.#open.size, maxSessions: this.maxSessions }; }

  async shutdown() {
    const all = [...this.#open.values()];
    this.#open.clear();
    await Promise.allSettled(all.map((e) => this.#saveClose(e)));
  }
}
