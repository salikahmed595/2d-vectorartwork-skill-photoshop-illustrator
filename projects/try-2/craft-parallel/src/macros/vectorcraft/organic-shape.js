// #script organic-shape
// An organic closed form (tail, leaf, cloud, hair lock, flame) through a few control points: one smooth cubic
// Bezier segment per point, the fewest anchors that hold the shape, never an ellipse or rectangle primitive.
// vc.args: { points: [[x,y],…] (3+), tension?: 0.2–2 (default 1, handle length), color?: "#rrggbb", name?: string }
var A = vc.args || {};

function fail(m) { throw new Error('organic-shape: ' + m); }
function num(v) { return typeof v === 'number' && isFinite(v); }
function f2(v) { return Math.round(v * 100) / 100; }

function closedBezier(poly, k) {
  var n = poly.length, d = 'M' + f2(poly[0][0]) + ' ' + f2(poly[0][1]);
  for (var i = 0; i < n; i++) {
    var p0 = poly[(i - 1 + n) % n], p1 = poly[i], p2 = poly[(i + 1) % n], p3 = poly[(i + 2) % n];
    d += ' C' + f2(p1[0] + k * (p2[0] - p0[0]) / 6) + ' ' + f2(p1[1] + k * (p2[1] - p0[1]) / 6) + ' ' +
      f2(p2[0] - k * (p3[0] - p1[0]) / 6) + ' ' + f2(p2[1] - k * (p3[1] - p1[1]) / 6) + ' ' + f2(p2[0]) + ' ' + f2(p2[1]);
  }
  return d + ' Z';
}

(function main() {
  var pts = A.points;
  if (!pts || pts.length < 3) fail('give at least 3 points');
  for (var i = 0; i < pts.length; i++) if (!pts[i] || !num(pts[i][0]) || !num(pts[i][1])) fail('point ' + i + ' must be [x, y]');
  var k = A.tension === undefined ? 1 : A.tension;
  if (!num(k) || k < 0.2 || k > 2) fail('tension must be from 0.2 to 2');
  var color = A.color || '#888888', name = A.name || 'Organic shape';
  var r = vc.run('path.create', { d: closedBezier(pts, k), closed: true });
  vc.run('select.set', { ids: [r.id] });
  vc.run('paint.setFill', { color: color });
  vc.run('paint.setStroke', { none: true });
  vc.run('object.setProps', { ids: [r.id], name: name });
  vc.log({ macro: 'organic-shape', id: r.id, name: name, anchors: pts.length });
})();
