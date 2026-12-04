/**
 * A job folder and its asset registry (job.json).
 *
 *   <job>/job.json                       registry: canvas, assets, stages, checkpoints, verdicts
 *   <job>/brief/                         client brief and style contract
 *   <job>/concepts/                      AI concept, reference only (never placed: see guard.checkPlacement)
 *   <job>/library/                       licence-checked building blocks (fonts, textures, icons)
 *   <job>/assets/<id>/work/              the asset's native working file (.vectorcraft / .pcraft)
 *   <job>/assets/<id>/export/            the asset's export that assembly places (.svg / .png)
 *   <job>/assets/<id>/checkpoints/<stage>/run-<n>/   one folder per stage attempt
 *   <job>/output/                        assembled artwork.psd + artwork.png
 *
 * Many agents update job.json at once, so every update is serialised in-process and written atomically.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isValidAssetId } from './guard.mjs';

export const STAGES = ['sketch', 'line-art', 'color-fill', 'texture', 'shadows-highlights', 'effects', 'color-grading'];
export const APPS = ['vector', 'raster'];
export const SEVERITIES = ['critical', 'major', 'minor', 'nit'];
export const MAX_CORRECTIONS = Number(process.env.LUMORA_MAX_STAGE_CORRECTIONS) || 6;
const MAX_SIDE = 30000;

const now = () => new Date().toISOString();

async function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, text, 'utf8');
  for (let i = 0; ; i++) {
    try { await fs.rename(tmp, file); return; } catch (e) {
      // Windows: a reader holding the file open makes rename fail for a moment.
      if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { await fs.rm(tmp, { force: true }); throw e; }
      await new Promise((r) => setTimeout(r, 15 * (i + 1)));
    }
  }
}

function side(name, v) {
  if (!Number.isInteger(v) || v < 1 || v > MAX_SIDE) throw new Error(`${name} must be a whole number of pixels from 1 to ${MAX_SIDE}`);
}

export class Job {
  #chain = Promise.resolve();
  constructor(dir, data) { this.dir = path.resolve(dir); this.data = data; }

  static file(dir) { return path.join(path.resolve(dir), 'job.json'); }

  static async create(dir, { width, height, title = '' } = {}) {
    side('width', width); side('height', height);
    const file = Job.file(dir);
    if (await fs.stat(file).then(() => true, () => false)) throw new Error(`${dir} is already a job`);
    for (const d of ['brief', 'concepts', 'library', 'assets', 'output']) await fs.mkdir(path.join(dir, d), { recursive: true });
    const job = new Job(dir, { version: 1, title: String(title), width, height, createdAt: now(), assets: {} });
    await writeAtomic(file, JSON.stringify(job.data, null, 2));
    return job;
  }

  static async load(dir) {
    const data = JSON.parse(await fs.readFile(Job.file(dir), 'utf8'));
    return new Job(dir, data);
  }

  assetDir(id) { return path.join(this.dir, 'assets', id); }

  asset(id) {
    const a = this.data.assets[id];
    if (!a) throw new Error(`no asset "${id}" in this job`);
    return a;
  }

  /** Serialise a change to the registry and persist it. fn mutates this.data and returns a value. */
  #update(fn) {
    const run = this.#chain.then(async () => {
      const r = await fn(this.data);
      await writeAtomic(Job.file(this.dir), JSON.stringify(this.data, null, 2));
      return r;
    });
    this.#chain = run.catch(() => {});
    return run;
  }

  addAsset(id, { app, owner, z } = {}) {
    return this.#update(async (d) => {
      if (!isValidAssetId(id)) throw new Error(`asset id "${id}" must be a lowercase slug (a-z, 0-9, -), max 48 characters`);
      if (!APPS.includes(app)) throw new Error(`app must be one of ${APPS.join(', ')}`);
      if (typeof owner !== 'string' || !owner.trim()) throw new Error('owner (the creating agent\'s name) is required');
      if (d.assets[id]) throw new Error(`asset "${id}" already exists`);
      for (const sub of ['work', 'export', 'checkpoints']) await fs.mkdir(path.join(this.assetDir(id), sub), { recursive: true });
      const a = { app, owner: owner.trim(), z: Number.isFinite(z) ? z : Object.keys(d.assets).length, createdAt: now(), stages: {} };
      d.assets[id] = a;
      return { id, ...a };
    });
  }

  nextCheckpoint(id, stage) {
    return this.#update(async () => {
      const a = this.asset(id);
      if (!STAGES.includes(stage)) throw new Error(`unknown stage "${stage}"; stages are ${STAGES.join(', ')}`);
      const s = (a.stages[stage] ??= { runs: 0, verdict: null, failsInARow: 0, history: [] });
      s.runs += 1;
      s.verdict = null; // a new attempt needs a new verdict
      const dir = path.join(this.assetDir(id), 'checkpoints', stage, `run-${s.runs}`);
      await fs.mkdir(dir, { recursive: true });
      s.last = { dir, at: now() };
      return { asset: id, stage, run: s.runs, dir };
    });
  }

  recordVerdict(id, stage, { verifier, pass, defects = [] } = {}) {
    return this.#update(async () => {
      const a = this.asset(id);
      const s = a.stages[stage];
      if (!s || s.runs === 0) throw new Error(`no checkpoint yet for ${id} / ${stage}: save one with asset_checkpoint first`);
      if (typeof verifier !== 'string' || !verifier.trim()) throw new Error('verifier name is required');
      if (verifier.trim() === a.owner) throw new Error('the verdict must come from an independent verifier, not the asset\'s creator');
      if (!Array.isArray(defects)) throw new Error('defects must be a list');
      defects.forEach((d, i) => {
        if (!d || !SEVERITIES.includes(d.severity)) throw new Error(`defect ${i}: severity must be one of ${SEVERITIES.join(', ')}`);
        for (const k of ['region', 'problem', 'expected', 'fix']) if (typeof d[k] !== 'string' || !d[k].trim()) throw new Error(`defect ${i}: ${k} is required`);
      });
      const blocking = defects.filter((d) => d.severity === 'critical' || d.severity === 'major');
      if (pass === true && blocking.length) throw new Error(`cannot pass ${id} / ${stage} with a critical or major defect (${blocking.length})`);
      const v = { verifier: verifier.trim(), pass: pass === true, defects, run: s.runs, at: now() };
      s.verdict = v;
      s.history.push(v);
      s.failsInARow = v.pass ? 0 : s.failsInARow + 1;
      return { ...v, corrections: s.failsInARow, escalate: s.failsInARow >= MAX_CORRECTIONS };
    });
  }

  /** Which asset stages still need a passing verdict before final assembly. */
  readiness() {
    const missing = [];
    const ids = Object.keys(this.data.assets).sort((x, y) => this.data.assets[x].z - this.data.assets[y].z);
    for (const id of ids) {
      for (const stage of STAGES) {
        const s = this.data.assets[id].stages[stage];
        if (!s || s.runs === 0) missing.push({ asset: id, stage, reason: 'no checkpoint' });
        else if (!s.verdict) missing.push({ asset: id, stage, reason: 'not verified' });
        else if (!s.verdict.pass) missing.push({ asset: id, stage, reason: 'failed verification' });
      }
    }
    return { ready: ids.length > 0 && missing.length === 0, assets: ids, missing };
  }
}
