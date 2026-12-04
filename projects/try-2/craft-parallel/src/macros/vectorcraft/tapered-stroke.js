// #script tapered-stroke
// Line art with intent: a stroke drawn as a filled shape whose width swells in the middle and tapers to fine
// tips, through Catmull-Rom curves (only cubic Bezier segments, no straight edges).
// vc.args: { points: [[x,y],…] (2+, the centre line), width: px (widest point), taper?: [start, end] (0–0.5 of
//            the length each, default [0.3, 0.3]), color?: "#rrggbb", name?: string }
// Runs headless through craft-parallel (asset_macro) or in the VectorCraft app (File › Scripts).
var A = vc.args || {};

function fail(m) { throw new Error('tapered-stroke: ' + m); }
function num(v) { return typeof v === 'number' && isFinite(v); }
function f2(v) { return Math.round(v * 100) / 100; }
function smooth(t) { return t * t * (3 - 2 * t); }

function widthAt(t, w, a, b) {
  var f = 1;
  if (a > 0 && t < a) f = Math.min(f, t / a);
  if (b > 0 && t > 1 - b) f = Math.min(f, (1 - t) / b);
  f = Math.max(0, Math.min(1, f));
  return w * (0.08 + 0.92 * smooth(f));
}

function catmull(p0, p1, p2, p3, t) {
  var t2 = t * t, t3 = t2 * t;
  function c(i) { return 0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3); }
  return [c(0), c(1)];
}

function sampleOpen(pts, per) {
  var out = [], n = pts.length;
  for (var i = 0; i < n - 1; i++) {
    var p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n - 1)];
    for (var k = 0; k < per; k++) out.push(catmull(p0, p1, p2, p3, k / per));
  }
  out.push(pts[n - 1]);
  return out;
}

function closedBezier(poly) {
  var n = poly.length, d = 'M' + f2(poly[0][0]) + ' ' + f2(poly[0][1]);
  for (var i = 0; i < n; i++) {
    var p0 = poly[(i - 1 + n) % n], p1 = poly[i], p2 = poly[(i + 1) % n], p3 = poly[(i + 2) % n];
    d += ' C' + f2(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + f2(p1[1] + (p2[1] - p0[1]) / 6) + ' ' +
      f2(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + f2(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + f2(p2[0]) + ' ' + f2(p2[1]);
  }
  return d + ' Z';
}

function outline(pts, w, a, b) {
  var c = sampleOpen(pts, 8), m = c.length, left = [], right = [];
  for (var i = 0; i < m; i++) {
    var p = c[Math.max(i - 1, 0)], q = c[Math.min(i + 1, m - 1)];
    var tx = q[0] - p[0], ty = q[1] - p[1], len = Math.sqrt(tx * tx + ty * ty) || 1;
    var nx = -ty / len, ny = tx / len, h = widthAt(i / (m - 1), w, a, b) / 2;
    left.push([c[i][0] + nx * h, c[i][1] + ny * h]);
    right.push([c[i][0] - nx * h, c[i][1] - ny * h]);
  }
  return left.concat(right.reverse());
}

(function main() {
  var pts = A.points;
  if (!pts || pts.length < 2) fail('give at least 2 points for the centre line');
  for (var i = 0; i < pts.length; i++) if (!pts[i] || !num(pts[i][0]) || !num(pts[i][1])) fail('point ' + i + ' must be [x, y]');
  if (!num(A.width) || A.width <= 0) fail('width must be a number above 0');
  var taper = A.taper || [0.3, 0.3];
  var a = taper[0], b = taper[1];
  if (!num(a) || !num(b) || a < 0 || b < 0 || a > 0.5 || b > 0.5) fail('taper must be [start, end], each from 0 to 0.5');
  var color = A.color || '#1a1a1a', name = A.name || 'Tapered stroke';
  var poly = outline(pts, A.width, a, b);
  var r = vc.run('path.create', { d: closedBezier(poly), closed: true });
  vc.run('select.set', { ids: [r.id] });
  vc.run('paint.setFill', { color: color });
  vc.run('paint.setStroke', { none: true });
  vc.run('object.setProps', { ids: [r.id], name: name });
  vc.log({ macro: 'tapered-stroke', id: r.id, name: name, anchors: poly.length });
})();
