// Integration: the real PhotoCraft / VectorCraft programs on this computer (no mocks).
// Skips (and says so) when the programs are not installed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findClis } from '../../src/config.mjs';
import { VectorCraftSession, PhotoCraftSession, EngineError } from '../../src/sessions.mjs';

const clis = findClis();
const skip = !clis.vectorcraft || !clis.photocraft ? 'PhotoCraft/VectorCraft not installed' : false;
let dir;
const open = [];
before(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-int-')); });
after(async () => { await Promise.allSettled(open.map((s) => s.close())); });

const exists = (p) => fs.stat(p).then((s) => s.size > 0, () => false);

test('VectorCraft: draw curves, export SVG + PNG, save and reopen the native file', { skip }, async () => {
  const root = path.join(dir, 'vc1'); await fs.mkdir(root);
  const s = await VectorCraftSession.start({ cli: clis.vectorcraft, root }); open.push(s);
  await s.newDoc(400, 300);
  const r = await s.exec([
    { id: 'path.create', params: { d: 'M20 150 C80 20 200 280 380 150 Q200 40 20 150 Z', closed: true } },
    { id: 'paint.setFill', params: { color: '#e0457b' } },
    { id: 'paint.setStroke', params: { none: true } },
  ]);
  assert.equal(r.completed, 3);
  await s.export(path.join(root, 'a.svg'));
  await s.export(path.join(root, 'a.png'));
  await s.save(path.join(root, 'a.vectorcraft'));
  assert.ok(await exists(path.join(root, 'a.png')));
  assert.match(await fs.readFile(path.join(root, 'a.svg'), 'utf8'), /fill="#e0457b"/);
  await s.close();

  const again = await VectorCraftSession.start({ cli: clis.vectorcraft, root }); open.push(again);
  await again.openFile(path.join(root, 'a.vectorcraft'));
  assert.equal(await again.pathCount(), 1);
});

test('VectorCraft refuses to write outside its root (engine-side confinement)', { skip }, async () => {
  const root = path.join(dir, 'vc2'); await fs.mkdir(root);
  const s = await VectorCraftSession.start({ cli: clis.vectorcraft, root }); open.push(s);
  await s.newDoc(100, 100);
  await assert.rejects(s.export(path.join(dir, 'escape.png')), EngineError);
  assert.equal(await exists(path.join(dir, 'escape.png')), false);
});

test('A failed step reports which step failed', { skip }, async () => {
  const root = path.join(dir, 'vc3'); await fs.mkdir(root);
  const s = await VectorCraftSession.start({ cli: clis.vectorcraft, root }); open.push(s);
  await s.newDoc(100, 100);
  await assert.rejects(s.exec([{ id: 'shape.ellipse', params: { x: 1, y: 1, width: 5, height: 5 } }, { id: 'no.such.command', params: {} }]), /step 1/);
});

test('Two VectorCraft sessions in parallel never share a document', { skip }, async () => {
  const roots = ['p1', 'p2'].map((n) => path.join(dir, n));
  await Promise.all(roots.map((r) => fs.mkdir(r)));
  const [a, b] = await Promise.all(roots.map((root) => VectorCraftSession.start({ cli: clis.vectorcraft, root })));
  open.push(a, b);
  await Promise.all([a.newDoc(200, 200), b.newDoc(200, 200)]);
  const shapes = (n) => Array.from({ length: n }, (_, i) => ({ id: 'shape.ellipse', params: { x: i, y: i, width: 10, height: 10 } }));
  await Promise.all([a.exec(shapes(3)), b.exec(shapes(7))]);
  assert.deepEqual(await Promise.all([a.pathCount(), b.pathCount()]), [3, 7]);
});

test('PhotoCraft: place a vector export as a Smart Object, add a named group and grade, save PSD', { skip }, async () => {
  const vroot = path.join(dir, 'vsrc'); const proot = path.join(dir, 'pc1');
  await fs.mkdir(vroot); await fs.mkdir(proot);
  const v = await VectorCraftSession.start({ cli: clis.vectorcraft, root: vroot }); open.push(v);
  await v.newDoc(320, 240);
  await v.exec([{ id: 'shape.ellipse', params: { x: 40, y: 40, width: 200, height: 120 } }, { id: 'paint.setFill', params: { color: '#3366ff' } }]);
  await v.export(path.join(vroot, 'part.svg'));

  const p = await PhotoCraftSession.start({ cli: clis.photocraft, root: proot, readRoots: [vroot] }); open.push(p);
  await p.newDoc(320, 240, 'transparent');
  const placed = await p.place(path.join(vroot, 'part.svg'));
  assert.equal(placed.smartObject, true);
  await p.exec([
    { id: 'layer.new.group', params: { name: 'Color Grading' } },
    { id: 'layer.newAdjustmentLayer.curves', params: { name: 'Grade - Curves', points: [[0, 0], [64, 52], [192, 205], [255, 255]] } },
  ]);
  await p.save(path.join(proot, 'out.psd'));
  await p.render(path.join(proot, 'out.png'));
  assert.ok(await exists(path.join(proot, 'out.psd')));
  const names = await p.layerNames();
  assert.ok(names.includes('part'), names.join(','));
  assert.ok(names.includes('Grade - Curves'), names.join(','));
});

test('A crashed engine fails pending calls with a clear error instead of hanging', { skip }, async () => {
  const root = path.join(dir, 'crash'); await fs.mkdir(root);
  const s = await VectorCraftSession.start({ cli: clis.vectorcraft, root });
  s.child.kill();
  await assert.rejects(s.newDoc(100, 100), /stopped|not running/);
});
