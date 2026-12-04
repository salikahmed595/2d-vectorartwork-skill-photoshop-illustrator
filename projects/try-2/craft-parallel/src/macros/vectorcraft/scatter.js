// #script scatter
// Repeated elements designed individually (stars, petals, dots): each one gets its own size, rotation, point count
// and proportions from a seeded generator, with a minimum gap so they never clump. Same seed, same layout.
// vc.args: { shape: "star"|"petal"|"dot", count: 1–500, area: [x, y, w, h], size: [min, max] (diameter px),
//            seed?: int, minGap?: px, color?: "#rrggbb", name?: string }
var A = vc.args || {};
var lastPlacement = [];

function fail(m) { throw new Error('scatter: ' + m); }
function num(v) { return typeof v === 'number' && isFinite(v); }
function f2(v) { return Math.round(v * 100) / 100; }

// VectorCraft's script engine has no Math.imul: 32-bit multiply by halves.
function imul(a, b) {
  var ah = (a >>> 16) & 0xffff, al = a & 0xffff, bh = (b >>> 16) & 0xffff, bl = b & 0xffff;
  return ((al * bl) + (((ah * bl + al * bh) << 16) >>> 0)) | 0;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = imul(a ^ (a >>> 15), 1 | a);
    t = (t + imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rot(x, y, cx, cy, deg) {
  var r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return [cx + x * c - y * s, cy + x * s + y * c];
}
function pt(p) { return f2(p[0]) + ' ' + f2(p[1]); }

// A sparkle star: n tips joined by inward-curving quadratic edges.
function star(p) {
  var n = 4 + Math.floor(p.k * 3), inner = p.r * (0.3 + 0.25 * p.k2), d = '';
  for (var i = 0; i <= n; i++) {
    var a = i / n * 360, tip = rot(0, -p.r, p.x, p.y, a + p.rot), mid = rot(0, -inner, p.x, p.y, a - 180 / n + p.rot);
    d += i === 0 ? 'M' + pt(tip) : ' Q' + pt(mid) + ' ' + pt(tip);
  }
  return d + ' Z';
}
// A petal: two quadratic curves from the base to the tip, slightly asymmetric.
function petal(p) {
  var w = p.r * (0.45 + 0.3 * p.k), base = rot(0, p.r, p.x, p.y, p.rot), tip = rot(0, -p.r, p.x, p.y, p.rot);
  var s1 = rot(-w * (0.9 + 0.2 * p.k2), 0, p.x, p.y, p.rot), s2 = rot(w * (1.1 - 0.2 * p.k2), 0, p.x, p.y, p.rot);
  return 'M' + pt(base) + ' Q' + pt(s1) + ' ' + pt(tip) + ' Q' + pt(s2) + ' ' + pt(base) + ' Z';
}
// A dot: a circle from four cubic arcs, a touch out of round so no two match.
function dot(p) {
  var k = 0.5523, rx = p.r, ry = p.r * (0.92 + 0.16 * p.k);
  function at(x, y) { return pt(rot(x, y, p.x, p.y, p.rot)); }
  return 'M' + at(0, -ry) +
    ' C' + at(k * rx, -ry) + ' ' + at(rx, -k * ry) + ' ' + at(rx, 0) +
    ' C' + at(rx, k * ry) + ' ' + at(k * rx, ry) + ' ' + at(0, ry) +
    ' C' + at(-k * rx, ry) + ' ' + at(-rx, k * ry) + ' ' + at(-rx, 0) +
    ' C' + at(-rx, -k * ry) + ' ' + at(-k * rx, -ry) + ' ' + at(0, -ry) + ' Z';
}

var SHAPES = { star: star, petal: petal, dot: dot };

(function main() {
  var make = SHAPES[A.shape];
  if (!make) fail('shape must be star, petal or dot');
  var count = A.count;
  if (!num(count) || count < 1 || count > 500 || Math.floor(count) !== count) fail('count must be a whole number from 1 to 500');
  var ar = A.area, sz = A.size;
  if (!ar || ar.length !== 4 || !num(ar[0]) || !num(ar[1]) || !(ar[2] > 0) || !(ar[3] > 0)) fail('area must be [x, y, width, height]');
  if (!sz || sz.length !== 2 || !(sz[0] > 0) || !(sz[1] >= sz[0])) fail('size must be [min, max] with 0 < min <= max');
  var gap = A.minGap === undefined ? 0 : A.minGap;
  if (!num(gap) || gap < 0) fail('minGap must be 0 or more');
  var rand = mulberry32(num(A.seed) ? A.seed : 1);
  var placed = [], tries = count * 80;
  while (placed.length < count && tries-- > 0) {
    var r = (sz[0] + rand() * (sz[1] - sz[0])) / 2;
    var x = ar[0] + r + rand() * Math.max(0, ar[2] - 2 * r), y = ar[1] + r + rand() * Math.max(0, ar[3] - 2 * r);
    var ok = true;
    for (var i = 0; i < placed.length && ok; i++) {
      var dx = placed[i].x - x, dy = placed[i].y - y;
      if (Math.sqrt(dx * dx + dy * dy) < placed[i].r + r + gap) ok = false;
    }
    if (ok) placed.push({ x: x, y: y, r: r, rot: rand() * 360, k: rand(), k2: rand() });
  }
  if (placed.length < count) fail('only ' + placed.length + ' of ' + count + ' fit; enlarge the area or lower count, size or minGap');
  lastPlacement = placed;
  var color = A.color || '#ffffff', name = A.name || 'Scatter', ids = [];
  for (var j = 0; j < placed.length; j++) ids.push(vc.run('path.create', { d: make(placed[j]), closed: true }).id);
  vc.run('select.set', { ids: ids });
  vc.run('paint.setFill', { color: color });
  vc.run('paint.setStroke', { none: true });
  for (var m = 0; m < ids.length; m++) vc.run('object.setProps', { ids: [ids[m]], name: name + ' ' + (m + 1) });
  var g = vc.run('object.group', { ids: ids });
  vc.run('object.setProps', { ids: [g.id], name: name });
  vc.log({ macro: 'scatter', group: g.id, name: name, count: ids.length });
})();
