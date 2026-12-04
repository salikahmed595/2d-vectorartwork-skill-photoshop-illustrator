// Integration: our macros inside the real engines (VectorCraft's script engine, PhotoCraft's command registry).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findClis } from '../../src/config.mjs';
import { VectorCraftSession, PhotoCraftSession } from '../../src/sessions.mjs';
import { VECTOR_MACROS, rasterSteps } from '../../src/macros/index.mjs';

const clis = findClis();
const skip = !clis.vectorcraft || !clis.photocraft ? 'PhotoCraft/VectorCraft not installed' : false;
let dir; let v; let p;
before(async () => {
  if (skip) return;
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-mac-'));
  v = await VectorCraftSession.start({ cli: clis.vectorcraft, root: dir });
  await v.newDoc(600, 400);
  p = await PhotoCraftSession.start({ cli: clis.photocraft, root: dir });
  await p.newDoc(600, 400, 'white');
});
after(async () => { await Promise.allSettled([v?.close(), p?.close()]); });

const svg = () => fs.readFile(path.join(dir, 'out.svg'), 'utf8');

test('every vector macro runs in the real VectorCraft script engine', { skip }, async () => {
  await v.runScript(VECTOR_MACROS['stage-layers'].file, {});
  await v.runScript(VECTOR_MACROS['tapered-stroke'].file, { points: [[40, 200], [200, 120], [380, 220], [560, 160]], width: 14, color: '#1b1b2f', name: 'Ink - contour' });
  await v.runScript(VECTOR_MACROS['organic-shape'].file, { points: [[300, 40], [380, 90], [360, 180], [260, 190], [230, 100]], color: '#f2a65a', name: 'Tail' });
  await v.runScript(VECTOR_MACROS.scatter.file, { shape: 'star', count: 12, area: [0, 0, 600, 120], size: [6, 16], seed: 3, minGap: 4, color: '#fff3c4', name: 'Stars' });
  await v.runScript(VECTOR_MACROS['pixel-grid'].file, { origin: [20, 300], cell: 8, rows: ['.aa.', 'abba', '.aa.'], palette: { a: '#2d1b4e', b: '#ffcc33' }, name: 'Coin' });
  await v.export(path.join(dir, 'out.svg'));
  await v.export(path.join(dir, 'out.png'));
  const text = await svg();
  // VectorCraft writes a name as id="Name" when it is a valid XML id, else as data-name="Name" beside an id.
  const named = (n) => text.includes(`data-name="${n.replace(/&/g, '&amp;')}"`) || text.includes(`id="${n}"`);
  for (const name of ['Ink - contour', 'Tail', 'Stars', 'Stars 12', 'Line Art', 'Shadows & Highlights', 'Color Grading', 'Coin', 'Coin a', 'Coin b']) assert.ok(named(name), name);
  assert.equal(await v.pathCount(), 1 + 1 + 12 + 2);
});

test('a macro error comes back as a clear message, and the document is unchanged', { skip }, async () => {
  const before = await v.pathCount();
  await assert.rejects(v.runScript(VECTOR_MACROS['tapered-stroke'].file, { points: [[0, 0]], width: 4 }), /at least 2 points/);
  assert.equal(await v.pathCount(), before);
});

test('raster recipes run in the real PhotoCraft and leave named layers', { skip }, async () => {
  await p.exec([{ id: 'layer.new.layer', params: { name: 'Character' } }]);
  await p.exec(rasterSteps('stage-groups', {}));
  await p.exec(rasterSteps('color-grade', { contrast: 0.3, vibrance: 20, warmth: 12 }));
  await p.exec(rasterSteps('rim-glow', { layer: 'Character', color: '#7fd4ff', size: 20 }));
  const names = await p.layerNames();
  for (const n of ['Character', 'Sketch', 'Color Grading', 'Grade - Curves', 'Grade - Vibrance', 'Grade - Warmth']) assert.ok(names.includes(n), `${n} in ${names.join(',')}`);
  await p.save(path.join(dir, 'grade.psd'));
  assert.ok((await fs.stat(path.join(dir, 'grade.psd'))).size > 0);
});
