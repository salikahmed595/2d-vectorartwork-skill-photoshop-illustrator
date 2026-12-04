// #script pixel-grid
// Pixel art drawn natively as vectors: each row is a string of palette keys ("." or " " = empty). Horizontal runs
// of one colour merge into one rectangle, and every colour becomes ONE compound path, named and grouped, so the
// art stays editable per colour and exports crisp at any scale (emotes, badges, pixel PFPs).
// vc.args: { rows: ["..aab.", …], palette: {a: "#rrggbb", …}, cell: px per pixel, origin?: [x, y], name?: string }
var A = vc.args || {};

function fail(m) { throw new Error('pixel-grid: ' + m); }
function num(v) { return typeof v === 'number' && isFinite(v); }
function f2(v) { return Math.round(v * 100) / 100; }
var HEX = /^#[0-9a-fA-F]{6}$/;

(function main() {
  var rows = A.rows, pal = A.palette || {}, cell = A.cell, o = A.origin || [0, 0];
  if (!rows || !rows.length || rows.length > 512) fail('rows must be 1 to 512 strings');
  var w = rows[0].length;
  if (w < 1 || w > 512) fail('rows must be 1 to 512 characters long');
  for (var i = 0; i < rows.length; i++) if (typeof rows[i] !== 'string' || rows[i].length !== w) fail('all rows must be strings of the same length');
  if (!num(cell) || cell <= 0 || cell > 256) fail('cell must be a size in px above 0 (max 256)');
  if (!num(o[0]) || !num(o[1])) fail('origin must be [x, y]');
  var keys = [];
  for (var k in pal) if (Object.prototype.hasOwnProperty.call(pal, k)) {
    if (k.length !== 1 || k === '.' || k === ' ') fail('palette keys must be single characters other than "." and " "');
    if (typeof pal[k] !== 'string' || !HEX.test(pal[k])) fail('palette colour for "' + k + '" must be #rrggbb');
    keys.push(k);
  }
  var d = {}, order = [];
  for (var y = 0; y < rows.length; y++) {
    var x = 0;
    while (x < w) {
      var ch = rows[y].charAt(x);
      if (ch === '.' || ch === ' ') { x++; continue; }
      if (!pal[ch]) fail('"' + ch + '" is not in the palette (row ' + y + ', column ' + x + ')');
      var end = x;
      while (end < w && rows[y].charAt(end) === ch) end++;
      var x0 = o[0] + x * cell, x1 = o[0] + end * cell, y0 = o[1] + y * cell, y1 = y0 + cell;
      if (!d[ch]) { d[ch] = []; order.push(ch); }
      d[ch].push('M' + f2(x0) + ' ' + f2(y0) + ' H' + f2(x1) + ' V' + f2(y1) + ' H' + f2(x0) + ' Z');
      x = end;
    }
  }
  if (!order.length) fail('the grid is empty');
  order.sort();
  var name = A.name || 'Pixel art', ids = [];
  for (var c = 0; c < order.length; c++) {
    var r = vc.run('path.create', { d: d[order[c]].join(' '), closed: true });
    vc.run('select.set', { ids: [r.id] });
    vc.run('paint.setFill', { color: pal[order[c]] });
    vc.run('paint.setStroke', { none: true });
    ids.push(r.id);
  }
  for (var n = 0; n < ids.length; n++) vc.run('object.setProps', { ids: [ids[n]], name: name + ' ' + order[n] });
  var g = vc.run('object.group', { ids: ids });
  vc.run('object.setProps', { ids: [g.id], name: name });
  vc.log({ macro: 'pixel-grid', group: g.id, colours: order.length, size: [w, rows.length] });
})();
