import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkSteps, resolveInside, checkPlacement, isValidAssetId, GuardError } from '../../src/guard.mjs';

const JOB = path.resolve('/jobs/job-1');

test('asset ids: lowercase slug only', () => {
  for (const ok of ['background', 'char-1', 'title', 'a']) assert.equal(isValidAssetId(ok), true, ok);
  for (const bad of ['', 'Back', '../x', 'a/b', 'a b', '-x', 'x'.repeat(49), null, 7]) assert.equal(isValidAssetId(bad), false, String(bad));
});

test('resolveInside keeps paths inside the root', () => {
  assert.equal(resolveInside(JOB, 'assets/bg/x.svg'), path.join(JOB, 'assets/bg/x.svg'));
  assert.equal(resolveInside(JOB, path.join(JOB, 'output', 'a.psd')), path.join(JOB, 'output', 'a.psd'));
  assert.throws(() => resolveInside(JOB, '../job-2/x.svg'), GuardError);
  assert.throws(() => resolveInside(JOB, path.resolve('/jobs/job-10/x.svg')), GuardError, 'a sibling with a shared prefix is outside');
  assert.throws(() => resolveInside(JOB, ''), GuardError);
  assert.throws(() => resolveInside(JOB, 'a\0b'), GuardError);
});

test('checkSteps refuses tracing, UI driving, plug-in installs and raw scripts', () => {
  const root = path.join(JOB, 'assets', 'bg');
  for (const id of ['imageTrace.make', 'object.imageTrace.expand', 'batchtrace', 'ui.menu.invoke', 'plugin.install', 'plugin.reload', 'script.run', 'file.automate.photomerge']) {
    assert.throws(() => checkSteps([{ id, params: {} }], { root }), GuardError, id);
  }
});

test('checkSteps allows normal drawing commands', () => {
  const root = path.join(JOB, 'assets', 'bg');
  const steps = [
    { id: 'path.create', params: { d: 'M0 0 C10 10 20 0 30 10 Z' } },
    { id: 'paint.setFill', params: { color: '#112233' } },
    { id: 'layer.new.group', params: { name: 'Line Art' } },
  ];
  assert.deepEqual(checkSteps(steps, { root }), steps);
});

test('checkSteps confines every path-like param to the asset root', () => {
  const root = path.join(JOB, 'assets', 'bg');
  assert.doesNotThrow(() => checkSteps([{ id: 'document.export', params: { path: 'export/bg.svg' } }], { root }));
  assert.throws(() => checkSteps([{ id: 'document.export', params: { path: '../char/export/char.svg' } }], { root }), GuardError);
  assert.throws(() => checkSteps([{ id: 'document.save', params: { path: 'C:/Windows/x.ai' } }], { root }), GuardError);
  assert.throws(() => checkSteps([{ id: 'action.batch', params: { folder: '../../..', destinationFolder: 'x' } }], { root }), GuardError);
});

test('checkSteps validates shape and size of the batch', () => {
  const root = path.join(JOB, 'assets', 'bg');
  assert.throws(() => checkSteps('nope', { root }), GuardError);
  assert.throws(() => checkSteps([], { root }), GuardError);
  assert.throws(() => checkSteps([{ params: {} }], { root }), GuardError);
  assert.throws(() => checkSteps([{ id: 'path.create', params: 'x' }], { root }), GuardError);
  assert.throws(() => checkSteps(Array.from({ length: 5001 }, () => ({ id: 'path.close' })), { root }), GuardError);
});

test('placement: only another asset export or the licensed library, never the concept', () => {
  assert.equal(checkPlacement(JOB, 'assets/char/export/char.svg'), path.join(JOB, 'assets/char/export/char.svg'));
  assert.equal(checkPlacement(JOB, 'library/blue_metal_plate-1k.jpg'), path.join(JOB, 'library/blue_metal_plate-1k.jpg'));
  assert.throws(() => checkPlacement(JOB, 'concepts/concept-v1.png'), /concept/i);
  assert.throws(() => checkPlacement(JOB, 'assets/char/work/char.vectorcraft'), GuardError, 'working files are not placeable, only exports');
  assert.throws(() => checkPlacement(JOB, 'brief/ref.png'), GuardError);
  assert.throws(() => checkPlacement(JOB, '../other/library/x.png'), GuardError);
});
