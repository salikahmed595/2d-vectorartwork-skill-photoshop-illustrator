// Unit tests for our own drawing features (route 2). The VectorCraft scripts are run in a Node vm with a fake
// `vc` that records every command, so the geometry and the command sequence are tested without the engine.
// tests/integration/macros.test.mjs runs the same files inside the real VectorCraft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { VECTOR_MACROS, RASTER_MACROS, macroList, rasterSteps } from '../../src/macros/index.mjs';
import { checkSteps } from '../../src/guard.mjs';

function runScript(name, args) {
  const calls = [];
  let next = 100;
  const vc = {
    args,
    run(id, params) { calls.push({ id, params }); return /create|group|new/.test(id) ? { id: next++ } : {}; },
    log() {},
  };
  // VectorCraft's script engine is older than Node's: no Math.imul (found by the integration test). Leave it out here too.
  const { imul, ...legacyMath } = Object.fromEntries(Object.getOwnPropertyNames(Math).map((k) => [k, Math[k]]));
  const ctx = vm.createContext({ vc, Math: legacyMath, JSON });
  vm.runInContext(fs.readFileSync(VECTOR_MACROS[name].file, 'utf8'), ctx, { filename: name });
  return { calls: JSON.parse(JSON.stringify(calls)), ctx };
}

const creates = (calls) => calls.filter((c) => c.id === 'path.create');
const segments = (d) => (d.match(/[CQLA]/g) ?? []);

test('every macro is listed with a description and its app', () => {
  const list = macroList();
  assert.ok(list.length >= 7);
  for (const m of list) { assert.ok(m.description.length > 20, m.name); assert.ok(['vector', 'raster'].includes(m.app)); }
  for (const m of Object.values(VECTOR_MACROS)) assert.ok(fs.existsSync(m.file), m.file);
});

test('tapered-stroke: one closed, curved, filled shape; thin at the tips and full width in the middle', () => {
  const { calls, ctx } = runScript('tapered-stroke', { points: [[0, 0], [100, 40], [200, 0]], width: 12, color: '#222222', name: 'Ink - jaw' });
  const c = creates(calls);
  assert.equal(c.length, 1);
  assert.equal(c[0].params.closed, true);
  assert.ok(segments(c[0].params.d).every((s) => s === 'C'), 'only cubic curves, no straight segments');
  assert.deepEqual(calls.find((x) => x.id === 'paint.setFill').params, { color: '#222222' });
  assert.deepEqual(calls.find((x) => x.id === 'paint.setStroke').params, { none: true });
  assert.equal(calls.find((x) => x.id === 'object.setProps').params.name, 'Ink - jaw');
  const w = ctx.widthAt;
  assert.ok(w(0, 12, 0.3, 0.3) < 1.5, 'starts thin');
  assert.ok(Math.abs(w(0.5, 12, 0.3, 0.3) - 12) < 1e-9, 'full width in the middle');
  assert.ok(w(1, 12, 0.3, 0.3) < 1.5, 'ends thin');
});

test('tapered-stroke refuses bad input with a clear message', () => {
  assert.throws(() => runScript('tapered-stroke', { points: [[0, 0]], width: 5 }), /at least 2 points/);
  assert.throws(() => runScript('tapered-stroke', { points: [[0, 0], [1, 1]], width: -1 }), /width/);
});

test('organic-shape: one cubic segment per given point, closed, never a primitive', () => {
  const pts = [[50, 0], [100, 40], [80, 100], [20, 100], [0, 40]];
  const { calls } = runScript('organic-shape', { points: pts, color: '#e0457b', name: 'Fox - tail' });
  const c = creates(calls);
  assert.equal(c.length, 1);
  assert.equal(segments(c[0].params.d).filter((s) => s === 'C').length, pts.length);
  assert.ok(!calls.some((x) => x.id.startsWith('shape.')), 'no ellipse/rectangle primitives');
  assert.match(c[0].params.d, /Z$/);
  assert.throws(() => runScript('organic-shape', { points: pts.slice(0, 2) }), /at least 3 points/);
});

test('scatter: seeded, deterministic, varied, inside the area and grouped', () => {
  const args = { shape: 'star', count: 25, area: [0, 0, 500, 300], size: [4, 14], seed: 7, minGap: 6, color: '#fff3c4', name: 'Stars' };
  const a = runScript('scatter', args);
  const b = runScript('scatter', args);
  const c = runScript('scatter', { ...args, seed: 8 });
  const da = creates(a.calls).map((x) => x.params.d);
  assert.equal(da.length, 25);
  assert.deepEqual(da, creates(b.calls).map((x) => x.params.d), 'same seed, same result');
  assert.notDeepEqual(da, creates(c.calls).map((x) => x.params.d), 'another seed, another layout');
  assert.ok(new Set(da).size === da.length, 'no two stars are copies');
  const placed = a.ctx.lastPlacement;
  for (const p of placed) { assert.ok(p.x >= 0 && p.x <= 500 && p.y >= 0 && p.y <= 300); assert.ok(p.r >= 2 && p.r <= 7); }
  const radii = new Set(placed.map((p) => p.r.toFixed(2)));
  assert.ok(radii.size > 10, 'sizes vary');
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const d = Math.hypot(placed[i].x - placed[j].x, placed[i].y - placed[j].y);
    assert.ok(d >= placed[i].r + placed[j].r + 6 - 1e-9, 'min gap kept');
  }
  const g = a.calls.find((x) => x.id === 'object.group');
  assert.ok(g, 'grouped');
  assert.equal(a.calls.filter((x) => x.id === 'object.setProps').at(-1).params.name, 'Stars');
});

test('scatter supports petals and dots, and refuses an unknown shape', () => {
  for (const shape of ['petal', 'dot']) assert.equal(creates(runScript('scatter', { shape, count: 5, area: [0, 0, 200, 200], size: [5, 10], seed: 1 }).calls).length, 5);
  assert.throws(() => runScript('scatter', { shape: 'cat', count: 5, area: [0, 0, 10, 10], size: [1, 2] }), /shape/);
});

test('stage-layers (vector): the seven stage layers, bottom to top', () => {
  const { calls } = runScript('stage-layers', {});
  assert.deepEqual(calls.filter((c) => c.id === 'layer.new').map((c) => c.params.name),
    ['Sketch', 'Line Art', 'Color Fill', 'Texture', 'Shadows & Highlights', 'Effects', 'Color Grading']);
});

test('raster recipes produce named, guard-clean steps', () => {
  const root = path.resolve('/jobs/j/assets/bg');
  const groups = rasterSteps('stage-groups', {});
  assert.equal(groups.length, 7);
  assert.ok(groups.every((s) => s.id === 'layer.new.group'));
  const grade = rasterSteps('color-grade', { contrast: 0.2, vibrance: 15, warmth: 10 });
  assert.deepEqual(grade.map((s) => s.params.name), ['Grade - Curves', 'Grade - Vibrance', 'Grade - Warmth']);
  const glow = rasterSteps('rim-glow', { layer: 'Character', color: '#7fd4ff', size: 18 });
  assert.equal(glow[0].id, 'layer.select');
  assert.equal(glow[1].id, 'layer.layerStyle.outerGlow');
  for (const s of [groups, grade, glow]) assert.doesNotThrow(() => checkSteps(s, { root }));
  assert.throws(() => rasterSteps('rim-glow', { color: '#fff' }), /layer/);
  assert.throws(() => rasterSteps('color-grade', { vibrance: 500 }), /vibrance/);
  assert.throws(() => rasterSteps('nope', {}), /unknown/);
  assert.ok(Object.keys(RASTER_MACROS).length >= 3);
});

test('pixel-grid: one compound path per colour, runs merged, exact cell geometry', () => {
  const { calls } = runScript('pixel-grid', { origin: [10, 20], cell: 4, rows: ['aab.', '.bb.'], palette: { a: '#ff0000', b: '#00ff00' }, name: 'Emote' });
  const c = creates(calls);
  assert.equal(c.length, 2, 'one path per colour');
  assert.equal(c[0].params.d, 'M10 20 H18 V24 H10 Z');
  assert.equal(c[1].params.d, 'M18 20 H22 V24 H18 Z M14 24 H22 V28 H14 Z');
  const names = calls.filter((x) => x.id === 'object.setProps').map((x) => x.params.name);
  assert.deepEqual(names, ['Emote a', 'Emote b', 'Emote']);
  assert.ok(calls.some((x) => x.id === 'object.group'));
});

test('pixel-grid refuses unknown colours, ragged rows and bad cells', () => {
  assert.throws(() => runScript('pixel-grid', { rows: ['ax'], palette: { a: '#000000' }, cell: 2 }), /"x" is not in the palette/);
  assert.throws(() => runScript('pixel-grid', { rows: ['aa', 'a'], palette: { a: '#000000' }, cell: 2 }), /same length/);
  assert.throws(() => runScript('pixel-grid', { rows: ['a'], palette: { a: '#000000' }, cell: 0 }), /cell/);
  assert.throws(() => runScript('pixel-grid', { rows: ['a'], palette: { a: 'red' }, cell: 2 }), /#rrggbb/);
});
