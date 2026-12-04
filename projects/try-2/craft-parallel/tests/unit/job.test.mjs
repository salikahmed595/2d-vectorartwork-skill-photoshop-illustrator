import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Job, STAGES } from '../../src/job.mjs';

let dir;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-job-')); });

test('the seven stages are the master orchestration stages, in order', () => {
  assert.deepEqual(STAGES, ['sketch', 'line-art', 'color-fill', 'texture', 'shadows-highlights', 'effects', 'color-grading']);
});

test('create writes the layout and job.json; load reads it back', async () => {
  const j = await Job.create(dir, { width: 1920, height: 1080, title: 'Test' });
  for (const d of ['brief', 'concepts', 'library', 'assets', 'output']) assert.ok((await fs.stat(path.join(dir, d))).isDirectory(), d);
  const again = await Job.load(dir);
  assert.equal(again.data.width, 1920);
  assert.equal(again.data.title, 'Test');
  await assert.rejects(Job.create(dir, { width: 10, height: 10 }), /already/);
});

test('create validates the canvas', async () => {
  await assert.rejects(Job.create(dir, { width: 0, height: 10 }), /width/);
  await assert.rejects(Job.create(dir, { width: 10, height: 99999 }), /height/);
});

test('addAsset registers an asset with its folders and z order; duplicates and bad ids are refused', async () => {
  const j = await Job.create(dir, { width: 100, height: 100 });
  const a = await j.addAsset('background', { app: 'vector', owner: 'agent-bg', z: 0 });
  assert.equal(a.app, 'vector');
  assert.ok((await fs.stat(path.join(dir, 'assets/background/export'))).isDirectory());
  await assert.rejects(j.addAsset('background', { app: 'vector', owner: 'x' }), /exists/);
  await assert.rejects(j.addAsset('Bad Id', { app: 'vector', owner: 'x' }), /asset id/);
  await assert.rejects(j.addAsset('t', { app: 'paint', owner: 'x' }), /app/);
});

test('parallel updates to job.json never lose a write', async () => {
  const j = await Job.create(dir, { width: 100, height: 100 });
  await Promise.all(Array.from({ length: 20 }, (_, i) => j.addAsset(`a${i}`, { app: i % 2 ? 'raster' : 'vector', owner: `o${i}`, z: i })));
  const again = await Job.load(dir);
  assert.equal(Object.keys(again.data.assets).length, 20);
});

test('checkpoints number their runs and stages must be known', async () => {
  const j = await Job.create(dir, { width: 100, height: 100 });
  await j.addAsset('bg', { app: 'vector', owner: 'creator' });
  const c1 = await j.nextCheckpoint('bg', 'sketch');
  const c2 = await j.nextCheckpoint('bg', 'sketch');
  assert.match(c1.dir, /checkpoints[\\/]sketch[\\/]run-1$/);
  assert.match(c2.dir, /run-2$/);
  await assert.rejects(j.nextCheckpoint('bg', 'polish'), /stage/);
  await assert.rejects(j.nextCheckpoint('nope', 'sketch'), /no asset/);
});

test('verdicts: the creator cannot pass its own stage; a pass needs no critical/major defect', async () => {
  const j = await Job.create(dir, { width: 100, height: 100 });
  await j.addAsset('bg', { app: 'vector', owner: 'creator' });
  await j.nextCheckpoint('bg', 'sketch');
  await assert.rejects(j.recordVerdict('bg', 'sketch', { verifier: 'creator', pass: true, defects: [] }), /independent/);
  await assert.rejects(j.recordVerdict('bg', 'line-art', { verifier: 'v', pass: true, defects: [] }), /checkpoint/);
  await assert.rejects(j.recordVerdict('bg', 'sketch', { verifier: 'v', pass: true, defects: [{ severity: 'major', region: 'hand', problem: 'p', expected: 'e', fix: 'f' }] }), /major/);
  const v = await j.recordVerdict('bg', 'sketch', { verifier: 'v', pass: false, defects: [{ severity: 'major', region: 'hand', problem: 'p', expected: 'e', fix: 'f' }] });
  assert.equal(v.pass, false);
  const ok = await j.recordVerdict('bg', 'sketch', { verifier: 'v', pass: true, defects: [{ severity: 'minor', region: 'r', problem: 'p', expected: 'e', fix: 'f' }] });
  assert.equal(ok.pass, true);
});

test('readiness lists exactly the asset stages not yet passed', async () => {
  const j = await Job.create(dir, { width: 100, height: 100 });
  await j.addAsset('bg', { app: 'vector', owner: 'c' });
  for (const s of STAGES) { await j.nextCheckpoint('bg', s); await j.recordVerdict('bg', s, { verifier: 'v', pass: true, defects: [] }); }
  await j.addAsset('title', { app: 'vector', owner: 'c' });
  const r = j.readiness();
  assert.equal(r.ready, false);
  assert.deepEqual(r.missing.map((m) => m.asset), Array(7).fill('title'));
});
