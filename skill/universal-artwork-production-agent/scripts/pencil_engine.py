#!/usr/bin/env python3
"""pencil_engine - production-grade Stage-1 sketching with Illustrator's real Pencil tool.

The agent draws every sketch line itself with the Pencil tool (mouse drags sent through computer-use
`computer_batch`). This engine makes those drags precise and verifiable instead of loose and drifting:

  * view lock      - before each batch a script sets zoom + centre so the batch's strokes sit inside the
                     safe drawing area, and reads back the real view bounds; screen points are computed
                     from those bounds, never from a stale screenshot.
  * zoom ladder    - small details are drawn zoomed in (1 screen px <= ~1 canvas px), big gestures zoomed
                     out, so every stroke gets enough mouse resolution.
  * dense sampling - Douglas-Peucker on screen pixels (tol 0.6 px) + max segment length, so curves keep
                     their shape and corners stay sharp with Pencil fidelity at "Accurate".
  * pass hierarchy - gesture -> construct -> block -> refine -> accent -> hatch, each on its own sublayer
                     with its own colour, weight and opacity, like a real artist's sketch.
  * readback check - after each batch a script reads the new paths back and matches each one to the
                     planned stroke it fits best BY GEOMETRY (never by draw order: a dropped stroke would
                     shift every later name). Drifted strokes and stray marks are deleted, drifted/missing
                     strokes are queued again (max 3 attempts); calibration is only nudged from passing
                     strokes of an intact batch, and by at most MAX_NUDGE screen px.
  * min length     - strokes under MIN_STROKE_PX on screen are skipped and reported: the Pencil drops them.
  * graphite style - optional: Illustrator's own "Pencil" art brushes (Artistic_ChalkCharcoalPencil) are applied to the
                     pencil-drawn paths of each pass (geometry stays the Pencil tool's; only the stroke
                     appearance changes, like picking a brush in the Brushes panel).

Workflow (one Bash call + one computer_batch per batch):

  python pencil_engine.py build PLAN.json --out DIR [--calib wx0,wy0,f] [--safe x0,y0,x1,y1]
  python pencil_engine.py calibrate DIR       # tick batch; then `calibrate DIR --fit` (once per UI layout)
  python pencil_engine.py step DIR N          # locks the view in Illustrator, prints the batch actions
      -> paste the printed actions into computer_batch (Illustrator frontmost, Pencil tool active)
  python pencil_engine.py check DIR N         # reads back, names, verifies; deletes + queues drift
  python pencil_engine.py requeue DIR         # turns drifted/missing strokes into new batches
  python pencil_engine.py style DIR           # applies pass styles / graphite brushes (after all batches)
  python pencil_engine.py lint PLAN.json      # production-quality lint of a stroke plan

Plan format (canvas px, y down, origin = artboard top-left):
  {"canvas": [2560, 1440], "layer": "S1 Pencil v2",
   "strokes": [{"id": "head-oval", "pass": "construct", "pts": [[x, y], ...], "zoom": 1.4}, ...]}
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

CLI = os.environ.get(
    "AI_CLI", r"C:/Users/salik/Documents/adobe-cli-anything/.venv/Scripts/cli-anything-illustrator.exe")

# Pass styles: colour hex, stroke width (pt), layer opacity (%), art brush applied by `style`, max zoom.
PASSES = {
    "gesture":   {"color": "#7fa7d9", "width": 1.5, "opacity": 40, "brush": None,               "tol": 7, "zmax": 0.9},
    "construct": {"color": "#7fa7d9", "width": 1.5, "opacity": 35, "brush": None,               "tol": 6, "zmax": 1.4},
    "block":     {"color": "#8b8f99", "width": 1.8, "opacity": 55, "brush": "Pencil - Thin",    "tol": 5, "zmax": 1.4},
    "refine":    {"color": "#2a2b30", "width": 1.0, "opacity": 92, "brush": "Pencil",           "tol": 3, "zmax": 2.0},
    "accent":    {"color": "#141519", "width": 1.6, "opacity": 100, "brush": "Pencil - Thick",  "tol": 3, "zmax": 2.0},
    # "Pencil - Feather" was tried live: it turns short hatch strokes into blotchy dashes with end dots.
    "hatch":     {"color": "#3a3c44", "width": 0.6, "opacity": 45, "brush": "Pencil - Thin",    "tol": 4, "zmax": 1.4},
}
PASS_ORDER = ["gesture", "construct", "block", "refine", "accent", "hatch"]
BRUSH_LIB = ("C:/Program Files/Adobe/Adobe Illustrator 2022/Presets/en_US/Brushes/Artistic/"
             "Artistic_ChalkCharcoalPencil.ai")
ZOOM_LADDER = [0.58, 0.9, 1.4, 2.0]   # Illustrator view.zoom = physical screen px per pt
MAX_ACTIONS = 400     # per computer_batch; fewer, fuller batches = fewer agent round trips
MAX_SEG = 60.0        # screen px; the Pencil records straight segments between mouse events, so long
                      # segments cost no accuracy - forcing 14 px splits doubled the JSON the agent re-types
SAMPLE_FRAC = 0.3     # Douglas-Peucker tolerance = 30% of the pass's screen tolerance
MIN_HATCH = 12.0      # canvas px; shorter hatch spans are dropped at planning time
MIN_STROKE_PX = 14.0  # screen px; Illustrator's Pencil silently drops shorter drags (live run, batch 17)


@dataclass
class Calib:
    wx0: float = 1.0        # screenshot-frame x of the canvas widget's left edge
    wy0: float = 22.0       # screenshot-frame y of the canvas widget's top edge
    f: float = 1456 / 1920  # screenshot-frame px per physical screen px


@dataclass
class View:
    L: float                # document x at the widget's left edge
    T: float                # document y (up) at the widget's top edge
    zoom: float


DEFAULT_SAFE = (80, 45, 1220, 785)  # screenshot-frame px free of toolbar / panels


# ----------------------------------------------------------------------------------------- geometry
def to_screen(p, v: View, c: Calib):
    s = v.zoom * c.f
    return (c.wx0 + (p[0] - v.L) * s, c.wy0 + (v.T + p[1]) * s)


def to_canvas(q, v: View, c: Calib):
    s = v.zoom * c.f
    return ((q[0] - c.wx0) / s + v.L, (q[1] - c.wy0) / s - v.T)


def _seg_dist(p, a, b):
    ax, ay = a
    dx, dy = b[0] - ax, b[1] - ay
    L2 = dx * dx + dy * dy
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2))
    return math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy))


def simplify(pts, tol):
    """Douglas-Peucker; keeps endpoints."""
    if len(pts) < 3:
        return list(pts)
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, k = -1.0, -1
        for m in range(i + 1, j):
            d = _seg_dist(pts[m], pts[i], pts[j])
            if d > best:
                best, k = d, m
        if best > tol:
            keep[k] = True
            stack += [(i, k), (k, j)]
    return [p for p, f in zip(pts, keep) if f]


def densify(pts, max_seg):
    out = [tuple(pts[0])]
    for a, b in zip(pts, pts[1:]):
        n = max(1, math.ceil(math.hypot(b[0] - a[0], b[1] - a[1]) / max_seg))
        out += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(1, n + 1)]
    return out


def length(pts):
    return sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))


def bbox(pts):
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))


def catmull(pts, per=6, closed=False):
    """Smooth polyline through control points (uniform Catmull-Rom)."""
    P = [tuple(p) for p in pts]
    if len(P) < 3:
        return P
    if closed:
        n = len(P)
        P = [P[-1]] + P + P[:2]
        rng = range(n)
    else:
        P = [P[0]] + P + [P[-1]]
        rng = range(len(pts) - 1)
    out = []
    for i in rng:
        p0, p1, p2, p3 = P[i], P[i + 1], P[i + 2], P[i + 3]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2
                                    + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3) for d in (0, 1)))
    out.append(out[0] if closed else P[-2])
    return out


# -------------------------------------------------------------------------------- artist helpers
def overshoot(pts, px):
    """Extend both ends along their tangents (sketch lines run slightly past corners)."""
    if px <= 0 or len(pts) < 2:
        return list(pts)

    def ext(a, b):
        d = math.hypot(a[0] - b[0], a[1] - b[1]) or 1
        return (a[0] + (a[0] - b[0]) / d * px, a[1] + (a[1] - b[1]) / d * px)
    return [ext(pts[0], pts[1])] + [tuple(p) for p in pts] + [ext(pts[-1], pts[-2])]


def artist_split(pts, max_len, overlap=0.15):
    """Break a long contour into overlapping arcs no longer than max_len (how an artist draws)."""
    total = length(pts)
    if total <= max_len:
        return [[tuple(p) for p in pts]]
    n = math.ceil(total / (max_len * (1 - overlap)))
    seg = total / n
    dense = densify(pts, max(1.0, seg / 40))
    cum = [0.0]
    for a, b in zip(dense, dense[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    out = []
    for i in range(n):
        s0 = max(0.0, i * seg - seg * overlap / 2)
        s1 = min(total, (i + 1) * seg + seg * overlap / 2)
        out.append([p for p, c in zip(dense, cum) if s0 <= c <= s1])
    return [o for o in out if len(o) >= 2]


def hatch(poly, angle_deg, spacing, inset=3.0, bow=0.03, taper=0.12, jitter=0.0, seed=1):
    """Hatching strokes clipped to a polygon (one stroke per scanline span).

    jitter (0..1) gives hand variation: spacing, angle (+-4 deg), start/end lengths and bow all wander,
    so the hatch reads as drawn, not ruled. jitter=0 keeps the old exact behaviour."""
    import random
    rnd = random.Random(seed)
    if jitter:
        out = []
        o_lo = min(p[0] * -math.sin(math.radians(angle_deg)) + p[1] * math.cos(math.radians(angle_deg)) for p in poly)
        o_hi = max(p[0] * -math.sin(math.radians(angle_deg)) + p[1] * math.cos(math.radians(angle_deg)) for p in poly)
        o = o_lo + spacing / 2
        k = 0
        while o < o_hi:
            ang = angle_deg + rnd.uniform(-4, 4) * jitter
            for ln in _hatch_exact(poly, ang, 1e9, inset + rnd.uniform(0, 8) * jitter, 0, 0,
                                   _offset=o, _ref=angle_deg):
                p0, p1 = ln[0], ln[-1]
                L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
                cut0, cut1 = rnd.uniform(0, 0.22) * jitter * L, rnd.uniform(0, 0.12) * jitter * L
                if L - cut0 - cut1 < MIN_HATCH:
                    continue
                ux, uy = (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L
                q0 = (p0[0] + ux * cut0, p0[1] + uy * cut0)
                q1 = (p1[0] - ux * cut1, p1[1] - uy * cut1)
                b = (bow + rnd.uniform(-0.02, 0.03) * jitter) * (L - cut0 - cut1)
                mid = ((q0[0] + q1[0]) / 2 - uy * b, (q0[1] + q1[1]) / 2 + ux * b)
                out.append([q0, mid, q1])
            o += spacing * (1 + rnd.uniform(-0.25, 0.25) * jitter)
            k += 1
        return out
    return _hatch_exact(poly, angle_deg, spacing, inset, bow, taper)


def _hatch_exact(poly, angle_deg, spacing, inset, bow, taper, _offset=None, _ref=None):
    a = math.radians(angle_deg)
    ux, uy = math.cos(a), math.sin(a)          # stroke direction
    nx, ny = -uy, ux                           # scan direction
    proj = [p[0] * nx + p[1] * ny for p in poly]
    lo, hi = min(proj), max(proj)
    out = []
    k = 0
    o = lo + spacing / 2
    if _offset is not None:                    # single scanline through the reference-angle offset
        r = math.radians(_ref)
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)
        # point on the reference scanline nearest the centroid, re-projected on this angle's normal
        rnx, rny = -math.sin(r), math.cos(r)
        d = _offset - (cx * rnx + cy * rny)
        px, py = cx + rnx * d, cy + rny * d
        o = px * nx + py * ny
        hi = o + 1e-6
    while o < hi:
        ts = []
        for p, q in zip(poly, poly[1:] + poly[:1]):
            dp, dq = p[0] * nx + p[1] * ny - o, q[0] * nx + q[1] * ny - o
            if (dp < 0) != (dq < 0):
                t = dp / (dp - dq)
                x, y = p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t
                ts.append(x * ux + y * uy)
        ts.sort()
        for t0, t1 in zip(ts[0::2], ts[1::2]):
            span = t1 - t0
            t0b, t1b = t0 + inset + span * taper * (k % 3) / 3, t1 - inset
            if t1b - t0b < MIN_HATCH:
                continue
            base = (o * nx, o * ny)
            p0 = (base[0] + ux * t0b, base[1] + uy * t0b)
            p1 = (base[0] + ux * t1b, base[1] + uy * t1b)
            mid = ((p0[0] + p1[0]) / 2 + nx * bow * (t1b - t0b), (p0[1] + p1[1]) / 2 + ny * bow * (t1b - t0b))
            out.append([p0, mid, p1])
        o += spacing
        k += 1
    return out


def point_in_poly(p, poly):
    x, y = p
    inside = False
    for a, b in zip(poly, poly[1:] + poly[:1]):
        if (a[1] > y) != (b[1] > y) and x < a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]):
            inside = not inside
    return inside


# ------------------------------------------------------------------------------------- planning
def pick_zoom(stroke, safe, c: Calib, margin=20):
    x0, y0, x1, y1 = bbox(stroke["pts"])
    want = stroke.get("zoom") or PASSES[stroke["pass"]]["zmax"]
    for z in sorted(ZOOM_LADDER, reverse=True):
        if z > want + 1e-9:
            continue
        s = z * c.f
        if (x1 - x0 + 2 * margin) * s <= safe[2] - safe[0] and (y1 - y0 + 2 * margin) * s <= safe[3] - safe[1]:
            return z
    return min(ZOOM_LADDER)


def plan_tiles(strokes, safe, c: Calib, margin=20):
    """Group strokes (per pass, per zoom) into views whose union bbox fits the safe area."""
    tiles = []
    for pname in PASS_ORDER:
        open_tiles = []
        for s in (s for s in strokes if s["pass"] == pname):
            z = pick_zoom(s, safe, c, margin)
            sc = z * c.f
            Wc, Hc = (safe[2] - safe[0]) / sc - 2 * margin, (safe[3] - safe[1]) / sc - 2 * margin
            b = bbox(s["pts"])
            for t in open_tiles:
                if t["zoom"] != z:
                    continue
                u = (min(t["bb"][0], b[0]), min(t["bb"][1], b[1]), max(t["bb"][2], b[2]), max(t["bb"][3], b[3]))
                if u[2] - u[0] <= Wc and u[3] - u[1] <= Hc:
                    t["bb"] = u
                    t["strokes"].append(s)
                    break
            else:
                t = {"pass": pname, "zoom": z, "bb": b, "strokes": [s]}
                open_tiles.append(t)
                tiles.append(t)
    for t in tiles:
        t["center"] = ((t["bb"][0] + t["bb"][2]) / 2, (t["bb"][1] + t["bb"][3]) / 2)
    return tiles


def sample_tol(pname):
    """Screen-px simplification tolerance for a pass: loose for construction, tight for contours."""
    return SAMPLE_FRAC * PASSES[pname]["tol"]


def stroke_actions(pts_canvas, v: View, c: Calib, tol=0.6, max_seg=MAX_SEG):
    dense = densify(pts_canvas, 2.0 / (v.zoom * c.f))      # ~2 screen px before simplification
    scr = simplify([to_screen(p, v, c) for p in dense], tol)
    scr = densify(scr, max_seg)
    pix = []
    for q in scr:
        r = (int(round(q[0])), int(round(q[1])))
        if not pix or r != pix[-1]:
            pix.append(r)
    if len(pix) == 1:
        pix.append((pix[0][0] + 1, pix[0][1]))
    # sacrificial stub: Illustrator's Pencil drops the last mouse event before mouse-up (measured live:
    # the whole final segment went missing). End with a 2 px continuation so only the stub is lost.
    (ax, ay), (bx, by) = pix[-2], pix[-1]
    seg = math.hypot(bx - ax, by - ay) or 1.0
    stub = (int(round(bx + 2 * (bx - ax) / seg)), int(round(by + 2 * (by - ay) / seg)))
    pix.append(stub if stub != pix[-1] else (bx + 1, by))
    acts = [{"action": "mouse_move", "coordinate": list(pix[0])},
            {"action": "left_mouse_down", "action_summary": "pencil down"}]
    acts += [{"action": "mouse_move", "coordinate": list(p)} for p in pix[1:]]
    acts.append({"action": "left_mouse_up", "action_summary": "pencil up"})
    return acts, pix


def drawable(pix):
    """True if a screen-px stroke is long enough for Illustrator's Pencil to turn into a path."""
    return length(pix) >= MIN_STROKE_PX


def in_safe(pix, safe):
    return all(safe[0] <= x <= safe[2] and safe[1] <= y <= safe[3] for x, y in pix)


def make_batches(strokes, safe, c: Calib):
    batches = []
    for t in plan_tiles(strokes, safe, c):
        cur, est = [], 0
        v0, tol = View(0, 0, t["zoom"]), sample_tol(t["pass"])
        for s in t["strokes"]:
            n = len(stroke_actions(s["pts"], v0, c, tol)[0])     # exact; translation-invariant
            if cur and est + n > MAX_ACTIONS:
                batches.append({"pass": t["pass"], "zoom": t["zoom"], "center": t["center"], "strokes": cur})
                cur, est = [], 0
            cur.append(s)
            est += n
        if cur:
            batches.append({"pass": t["pass"], "zoom": t["zoom"], "center": t["center"], "strokes": cur})
    return batches


# ---------------------------------------------------------------------------------- JSX builders
def _hex(h):
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


JSX_JSON = r'''function J(o){if(o===null||o===undefined)return "null";var t=typeof o;
if(t=="number")return isFinite(o)?String(o):"null";if(t=="boolean")return String(o);
if(t=="string")return '"'+o.replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"';
if(o instanceof Array){var a=[];for(var i=0;i<o.length;i++)a.push(J(o[i]));return "["+a.join(",")+"]";}
var r=[];for(var k in o)r.push(J(k)+":"+J(o[k]));return "{"+r.join(",")+"}";}
'''


def jsx_layers(parent):
    return (f'var d=app.activeDocument;var P;try{{P=d.layers.getByName("{parent}");}}catch(e){{P=d.layers.add();P.name="{parent}";}}\n'
            'P.visible=true;P.locked=false;\n'
            'function sub(n){var L;try{L=P.layers.getByName(n);}catch(e){L=P.layers.add();L.name=n;}'
            'L.visible=true;L.locked=false;return L;}\n')


def jsx_prepare(parent, pname, center, zoom, safe, c: Calib):
    st = PASSES[pname]
    r, g, b = _hex(st["color"])
    scx, scy = (safe[0] + safe[2]) / 2, (safe[1] + safe[3]) / 2
    return JSX_JSON + jsx_layers(parent) + f"""
var L=sub("{pname}");L.opacity={st['opacity']};d.activeLayer=L;
var col=new RGBColor();col.red={r};col.green={g};col.blue={b};
d.defaultFilled=false;d.defaultStroked=true;d.defaultStrokeColor=col;d.defaultStrokeWidth={st['width']};
d.selection=null;
var v=d.views[0];v.zoom={zoom};
var s=({zoom})*({c.f});
var Lx=({center[0]})-(({scx})-({c.wx0}))/s;var Ty=-({center[1]})+(({scy})-({c.wy0}))/s;
var b0=v.bounds;var W=b0[2]-b0[0],H=b0[1]-b0[3];
v.centerPoint=[Lx+W/2,Ty-H/2];
var b=v.bounds;
J({{L:b[0],T:b[1],R:b[2],B:b[3],zoom:v.zoom,count:L.pathItems.length,layer:L.name}});
"""


def jsx_readback(parent, pname):
    """Geometry of every not-yet-verified path on the pass layer, with its layer index. Naming happens
    afterwards from geometry (match_paths), never from draw order: a dropped stroke would shift all names."""
    return JSX_JSON + jsx_layers(parent) + f"""
var L=sub("{pname}");var out=[];
for(var i=0;i<L.pathItems.length;i++){{var p=L.pathItems[i];if(p.name.indexOf("pz:")==0)continue;var a=[];
  for(var m=0;m<p.pathPoints.length;m++){{var q=p.pathPoints[m];
    a.push([q.anchor[0],-q.anchor[1],q.leftDirection[0],-q.leftDirection[1],q.rightDirection[0],-q.rightDirection[1]]);}}
  out.push({{idx:i,closed:p.closed,pts:a}});}}
J({{fresh:out.length,paths:out}});
"""


def jsx_name_and_prune(parent, pname, rename, remove):
    """rename: {layer_idx: name}; remove: [layer_idx]. Indices come from the readback just before."""
    return JSX_JSON + jsx_layers(parent) + f"""
var L=sub("{pname}");var ren={json.dumps({str(k): v for k, v in rename.items()})};var rm={json.dumps(sorted(remove, reverse=True))};
var items=[];for(var i=0;i<L.pathItems.length;i++)items.push(L.pathItems[i]);
for(var k in ren)items[parseInt(k,10)].name=ren[k];
for(var j=0;j<rm.length;j++)items[rm[j]].remove();
J({{renamed:ren?1:0,removed:rm.length}});
"""


def jsx_style(parent, use_brushes=True):
    want = sorted({st["brush"] for st in PASSES.values() if st["brush"]}) if use_brushes else []
    styles = {k: (v["brush"] if use_brushes else None) for k, v in PASSES.items()}
    return JSX_JSON + jsx_layers(parent) + f"""
var want={json.dumps(want)};var report={{imported:[],applied:{{}},missing:[]}};
function has(n){{try{{d.brushes.getByName(n);return true;}}catch(e){{return false;}}}}
var need=[];for(var i=0;i<want.length;i++)if(!has(want[i]))need.push(want[i]);
if(need.length){{var lib=app.open(File("{BRUSH_LIB}"));
  for(var i=0;i<need.length;i++){{try{{var br=lib.brushes.getByName(need[i]);var t=lib.pathItems.add();
    t.setEntirePath([[0,0],[50,0]]);t.stroked=true;t.filled=false;br.applyTo(t);
    var cp=t.duplicate(P,ElementPlacement.PLACEATEND);cp.remove();report.imported.push(need[i]);}}
    catch(e){{report.missing.push(need[i]+": "+e);}}}}
  lib.close(SaveOptions.DONOTSAVECHANGES);d.activate();}}
var styles={json.dumps(styles)};var looks={json.dumps({k: [v["opacity"], v["width"]] for k, v in PASSES.items()})};
for(var pn in styles){{var L;try{{L=P.layers.getByName(pn);}}catch(e){{continue;}}var bn=styles[pn];var n=0;
  L.opacity=looks[pn][0];for(var i=0;i<L.pathItems.length;i++)L.pathItems[i].strokeWidth=looks[pn][1];
  if(bn&&has(bn)){{var br=d.brushes.getByName(bn);for(var i=0;i<L.pathItems.length;i++){{br.applyTo(L.pathItems[i]);n++;}}}}
  report.applied[pn]=n;}}
J(report);
"""


def run_jsx(code, timeout=180):
    with tempfile.NamedTemporaryFile("w", suffix=".jsx", delete=False, encoding="utf-8") as fh:
        fh.write(code)
        path = fh.name
    env = {}
    try:
        for _ in range(3):   # the COM bridge sometimes drops the first call
            r = subprocess.run([CLI, "--json", "script", "run", "--file", path],
                               capture_output=True, text=True, timeout=timeout)
            try:
                env = json.loads(r.stdout)
            except json.JSONDecodeError:
                env = {"ok": False, "error": r.stdout + r.stderr}
            if env.get("ok"):
                res = env.get("result")
                return json.loads(res) if isinstance(res, str) and res[:1] in "{[" else res
        raise RuntimeError(f"Illustrator script failed: {env}")
    finally:
        os.unlink(path)


# ---------------------------------------------------------------------------------- verification
def flatten_bezier(pts, closed, per=8):
    """pts: [ax, ay, lx, ly, rx, ry] per anchor (canvas coords) -> polyline."""
    out = []
    segs = list(zip(pts, pts[1:])) + ([(pts[-1], pts[0])] if closed and len(pts) > 1 else [])
    for a, b in segs:
        p0, p1, p2, p3 = (a[0], a[1]), (a[4], a[5]), (b[2], b[3]), (b[0], b[1])
        for k in range(per):
            t = k / per
            mt = 1 - t
            out.append(tuple(mt ** 3 * p0[d] + 3 * mt * mt * t * p1[d] + 3 * mt * t * t * p2[d] + t ** 3 * p3[d]
                             for d in (0, 1)))
    if pts:
        out.append(out[0] if closed and out else (pts[-1][0], pts[-1][1]))
    return out


def poly_dist(p, poly):
    if len(poly) == 1:
        return math.hypot(p[0] - poly[0][0], p[1] - poly[0][1])
    return min(_seg_dist(p, a, b) for a, b in zip(poly, poly[1:]))


def deviation(expected, drawn):
    """Symmetric mean nearest distance (canvas px) between planned and drawn polylines."""
    e, d = densify(expected, 6), densify(drawn, 6)
    a = sum(poly_dist(p, d) for p in e) / len(e)
    b = sum(poly_dist(p, e) for p in d) / len(d)
    return max(a, b)


def match_paths(planned, drawn, gate=None):
    """Assign drawn polylines to planned strokes by geometry (greedy on ascending deviation).

    planned: {sid: pts}; drawn: [pts]. A pair is only considered when its deviation is under `gate`
    (default: generous, 25% of the planned stroke's length + 20 px) so a stray path is not forced onto a
    stroke. Returns (matches [(drawn_idx, sid, dev)], missing [sid], extra [drawn_idx]).
    """
    cand = []
    for i, d in enumerate(drawn):
        for sid, pts in planned.items():
            g = gate if gate is not None else 0.25 * length(pts) + 20
            # cheap reject on endpoint distance before the full deviation
            if min(math.dist(d[0], pts[0]), math.dist(d[0], pts[-1])) > g + length(pts):
                continue
            dev = deviation(pts, d)
            if dev <= g:
                cand.append((dev, i, sid))
    cand.sort()
    used_i, used_s, matches = set(), set(), []
    for dev, i, sid in cand:
        if i in used_i or sid in used_s:
            continue
        used_i.add(i)
        used_s.add(sid)
        matches.append((i, sid, dev))
    matches.sort()
    missing = [sid for sid in planned if sid not in used_s]
    extra = [i for i in range(len(drawn)) if i not in used_i]
    return matches, missing, extra


def end_gaps(planned, drawn):
    """(start_gap, end_gap): distance from the planned stroke's ends to the drawn curve (canvas px).
    The mean deviation hides a missing tail on a long stroke; this does not."""
    return poly_dist(planned[0], drawn), poly_dist(planned[-1], drawn)


def tolerance(zoom, c: Calib, px=3.0):
    """Allowed mean deviation in canvas px for a pass whose screen tolerance is `px`."""
    return px / (zoom * c.f) + 1.5


def icp_offset(items, iters=4):
    """Translation (dx, dy) that best maps planned onto drawn strokes, using nearest points along the
    whole curves (robust to the Pencil tool trimming stroke ends). items: [(expected_pts, drawn_pts)]."""
    dx = dy = 0.0
    for _ in range(iters):
        sx = sy = n = 0
        for exp, drawn in items:
            e = [(x + dx, y + dy) for x, y in densify(exp, 4)]
            for p in densify(drawn, 4)[2:-2] or densify(drawn, 4):
                best, bq = 1e18, None
                for a, b in zip(e, e[1:]):
                    ax, ay = a
                    vx, vy = b[0] - ax, b[1] - ay
                    L2 = vx * vx + vy * vy
                    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((p[0] - ax) * vx + (p[1] - ay) * vy) / L2))
                    q = (ax + t * vx, ay + t * vy)
                    d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2
                    if d < best:
                        best, bq = d, q
                sx += p[0] - bq[0]
                sy += p[1] - bq[1]
                n += 1
        if not n:
            break
        dx += sx / n
        dy += sy / n
    return dx, dy


def fit_offset(pairs):
    """Least-squares translation from (expected, drawn) point pairs."""
    n = len(pairs)
    return (sum(d[0] - e[0] for e, d in pairs) / n, sum(d[1] - e[1] for e, d in pairs) / n)


# ------------------------------------------------------------------------------------------ lint
def lint(plan):
    """Production-quality warnings for a stroke plan (sketch-stage craft rules)."""
    w = []
    S = plan["strokes"]
    ink = {p: 0.0 for p in PASSES}
    for s in S:
        if s["pass"] not in PASSES:
            w.append(f"{s['id']}: unknown pass {s['pass']}")
            continue
        ink[s["pass"]] += length(s["pts"])
    total = sum(ink.values()) or 1
    if (ink["gesture"] + ink["construct"]) / total > 0.45:
        w.append("construction/gesture ink > 45% of total: the sketch will read as scaffolding, not drawing")
    if ink["refine"] == 0:
        w.append("no refine pass: a sketch needs committed contour lines over the construction")
    if ink["accent"] == 0:
        w.append("no accent pass: no line-weight hierarchy (silhouette, overlaps, shadow side)")
    if ink["hatch"] == 0:
        w.append("no hatch pass: no value structure in the sketch")
    for s in S:
        if s["pass"] in ("refine", "accent") and len(s["pts"]) > 3:
            p, q = s["pts"][0], s["pts"][-1]
            if math.hypot(p[0] - q[0], p[1] - q[1]) < 4 and length(s["pts"]) > 400:
                w.append(f"{s['id']}: long closed loop in {s['pass']} - break it into overlapping form arcs")
            if length(s["pts"]) > 900:
                w.append(f"{s['id']}: {length(s['pts']):.0f}px single {s['pass']} stroke - split with artist_split()")
    ids = [s["id"] for s in S]
    if len(ids) != len(set(ids)):
        w.append("duplicate stroke ids")
    return w


# ------------------------------------------------------------------------------------------- CLI
def _cfg(out):
    return json.loads((Path(out) / "engine.json").read_text())


def _save(out, cfg):
    (Path(out) / "engine.json").write_text(json.dumps(cfg, indent=1))


def cmd_build(a):
    plan = json.loads(Path(a.plan).read_text())
    c = Calib(*map(float, a.calib.split(","))) if a.calib else Calib()
    safe = tuple(map(float, a.safe.split(","))) if a.safe else DEFAULT_SAFE
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    old = _cfg(out) if (out / "engine.json").exists() else {}
    if old.get("calib") and not a.calib:
        c = Calib(**old["calib"])          # keep a fitted calibration across rebuilds
    batches = make_batches(plan["strokes"], safe, c)
    _save(out, {"layer": plan.get("layer", "S1 Pencil v2"), "calib": c.__dict__, "safe": safe,
                "batches": batches, "done": [], "redo": []})
    for w in lint(plan):
        print("LINT:", w)
    print(json.dumps({"batches": len(batches), "strokes": len(plan["strokes"]),
                      "per_pass": {p: sum(1 for b in batches if b["pass"] == p) for p in PASS_ORDER}}))


def cmd_step(a):
    cfg = _cfg(a.out)
    b = cfg["batches"][a.n]
    c, safe = Calib(**cfg["calib"]), tuple(cfg["safe"])
    res = run_jsx(jsx_prepare(cfg["layer"], b["pass"], b["center"], b["zoom"], safe, c))
    v = View(res["L"], res["T"], res["zoom"])
    acts, names = [], []
    for s in b["strokes"]:
        sa, pix = stroke_actions(s["pts"], v, c, sample_tol(b["pass"]))
        if not drawable(pix):
            print(f"SKIP {s['id']}: {length(pix):.0f} screen px is too short for the Pencil", file=sys.stderr)
            cfg.setdefault("skipped", []).append(s["id"])
            continue
        if not in_safe(pix, safe):
            print(f"SKIP {s['id']}: leaves the safe area at this view", file=sys.stderr)
            cfg["redo"].append(s["id"])
            continue
        if acts and len(acts) + len(sa) > MAX_ACTIONS:
            print(f"DEFER {s['id']}: batch full", file=sys.stderr)
            cfg["redo"].append(s["id"])
            continue
        acts += sa
        names.append(s["id"])
    b["view"], b["drawn"], b["calib_used"] = res, names, dict(c.__dict__)
    _save(a.out, cfg)
    print(json.dumps(acts, separators=(",", ":")))


MAX_NUDGE = 6.0        # screen px; a bigger shift is a view/focus fault, not calibration error


def calib_nudge(ok_pairs, n_drawn, n_fresh, n_bad, s, damp=0.7, floor=0.8):
    """Damped calibration correction (screen px) from strokes that PASSED, or None.

    Refuses when the batch is not intact (paths missing, or more than a quarter drifted): that pattern
    means focus loss / a moved view, and fitting it would poison every later batch (live run, batch 17).
    """
    if not ok_pairs or n_fresh != n_drawn or n_bad > max(1, n_drawn // 4):
        return None
    dx, dy = icp_offset(ok_pairs)
    nx, ny = -damp * dx * s, -damp * dy * s
    mag = math.hypot(nx, ny)
    if mag <= floor:
        return (0.0, 0.0)
    if mag > MAX_NUDGE:
        nx, ny = nx * MAX_NUDGE / mag, ny * MAX_NUDGE / mag
    return (nx, ny)


MAX_ATTEMPTS = 3       # a stroke that fails this many times is reported, not retried forever


def cmd_check(a):
    cfg = _cfg(a.out)
    b = cfg["batches"][a.n]
    c = Calib(**cfg["calib"])
    pname = b["pass"]
    rb = run_jsx(jsx_readback(cfg["layer"], pname))
    planned = {s["id"]: s["pts"] for s in b["strokes"] if s["id"] in b["drawn"]}
    drawn = [flatten_bezier(p["pts"], p["closed"]) for p in rb["paths"]]
    matches, missing, extra = match_paths(planned, drawn)
    tol = tolerance(b["zoom"], c, PASSES[pname]["tol"])
    rename, remove, bad, ok_pairs, report = {}, [], [], [], []
    if rb["fresh"] != len(b["drawn"]):
        report.append(f"expected {len(b['drawn'])} new paths, found {rb['fresh']}")
    for i, sid, dev in matches:
        idx = rb["paths"][i]["idx"]
        gap = 0.0 if rb["paths"][i]["closed"] or math.dist(planned[sid][0], planned[sid][-1]) < 1             else max(end_gaps(planned[sid], drawn[i]))
        gap_tol = 2 * PASSES[pname]["tol"] / (b["zoom"] * c.f) + 1.5
        ok = dev <= tol and gap <= gap_tol
        report.append(f"{sid}: dev {dev:.1f}px (tol {tol:.1f}) end-gap {gap:.1f}px (tol {gap_tol:.1f}) "
                      f"{'OK' if ok else 'DRIFT'}")
        if ok:
            rename[idx] = f"pz:{pname}:{sid}"
            ok_pairs.append((planned[sid], drawn[i]))
        else:
            remove.append(idx)
            bad.append(sid)
    for i in extra:
        remove.append(rb["paths"][i]["idx"])
        report.append(f"unplanned path #{rb['paths'][i]['idx']} removed (stray mark)")
    for sid in missing:
        report.append(f"{sid}: no path found (dropped by the Pencil?)")
    if rename or remove:
        run_jsx(jsx_name_and_prune(cfg["layer"], pname, rename, remove))
    attempts = cfg.setdefault("attempts", {})
    for sid in bad + missing:
        attempts[sid] = attempts.get(sid, 0) + 1
        if attempts[sid] >= MAX_ATTEMPTS:
            cfg.setdefault("failed", []).append(sid)
            report.append(f"{sid}: failed {attempts[sid]}x, not requeued")
        else:
            cfg["redo"].append(sid)
    # closed loop on calibration, from passing strokes only; refused when the batch shows a focus/view fault
    intact = len(rb["paths"]) if not extra else -1
    nudge = calib_nudge(ok_pairs, len(b["drawn"]), intact, len(bad), b["zoom"] * c.f)
    if nudge is None:
        report.append("calibration NOT nudged: batch not intact - screenshot, fix focus, then requeue")
    elif nudge != (0.0, 0.0):
        c.wx0 += nudge[0]
        c.wy0 += nudge[1]
        cfg["calib"] = c.__dict__
        report.append(f"calibration nudged by {nudge[0]:.2f},{nudge[1]:.2f} screen px")
    cfg["done"].append(a.n)
    _save(a.out, cfg)
    print(json.dumps({"batch": a.n, "ok": not bad and not missing and not extra,
                      "deleted": bad, "missing": missing, "stray": len(extra), "report": report}, indent=1))


def cmd_requeue(a):
    """Turn the redo list into new batches (re-planned for their pass/zoom)."""
    cfg = _cfg(a.out)
    redo = set(cfg["redo"])
    seen, strokes = set(), []
    for b in cfg["batches"]:
        for s in b["strokes"]:
            if s["id"] in redo and s["id"] not in seen:
                seen.add(s["id"])
                strokes.append(s)
    new = make_batches(strokes, tuple(cfg["safe"]), Calib(**cfg["calib"]))
    start = len(cfg["batches"])
    cfg["batches"] += new
    cfg["redo"] = []
    _save(a.out, cfg)
    print(json.dumps({"new_batches": list(range(start, start + len(new)))}))


def next_actions(cfg):
    """What `next` will do, in order: check every drawn-but-unchecked batch, requeue drift, then step the
    next undrawn batch (or report done). Re-evaluated after each action, so a check that finds drift
    leads to a requeue before anything new is drawn."""
    done = set(cfg["done"])
    out = [("check", i) for i, b in enumerate(cfg["batches"]) if "drawn" in b and i not in done]
    unstarted = [i for i, b in enumerate(cfg["batches"]) if "drawn" not in b]
    if unstarted:
        return out + [("step", unstarted[0])]
    if cfg["redo"]:
        return out + [("requeue",), ("step", len(cfg["batches"]))]
    return out + [("done",)]


def cmd_next(a):
    """One call per batch: verify what was just drawn, requeue drift, lock the view for the next batch and
    print its actions (stdout). Progress and problems go to stderr in one line each."""
    import contextlib
    import io
    while True:
        cfg = _cfg(a.out)
        act = next_actions(cfg)[0]
        if act[0] == "check":
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                cmd_check(argparse.Namespace(out=a.out, n=act[1]))
            r = json.loads(buf.getvalue())
            issues = [x for x in r["report"] if not x.endswith(" OK")]
            print(f"check {act[1]}: {'OK' if r['ok'] else 'ISSUES'} ({len(r['report']) - len(issues)} strokes ok)"
                  + ("; " + " | ".join(issues) if issues else ""), file=sys.stderr)
        elif act[0] == "requeue":
            with contextlib.redirect_stdout(sys.stderr):
                cmd_requeue(argparse.Namespace(out=a.out))
        elif act[0] == "step":
            b = cfg["batches"][act[1]]
            print(f"step {act[1]}/{len(cfg['batches']) - 1}: {b['pass']} zoom {b['zoom']}, "
                  f"{len(b['strokes'])} strokes", file=sys.stderr)
            cmd_step(argparse.Namespace(out=a.out, n=act[1]))
            return
        else:
            print(json.dumps({"done": True, "batches": len(cfg["batches"]),
                              "skipped": cfg.get("skipped", []), "failed": cfg.get("failed", [])}))
            return


def cmd_style(a):
    print(json.dumps(run_jsx(jsx_style(_cfg(a.out)["layer"], not a.no_brushes)), indent=1))


CAL_TICKS = [[(1000, 500), (1060, 500), (1060, 560)], [(1600, 900), (1660, 900), (1660, 960)],
             [(500, 1100), (560, 1100), (560, 1160)]]


def cmd_calibrate(a):
    """Without --fit: lock a fit view and print a 3-tick batch. With --fit: read ticks, fit wx0/wy0, delete."""
    cfg = _cfg(a.out)
    c, safe = Calib(**cfg["calib"]), tuple(cfg["safe"])
    if not a.fit:
        res = run_jsx(jsx_prepare(cfg["layer"], "construct", (1280, 720), 0.58, safe, c))
        v = View(res["L"], res["T"], res["zoom"])
        acts = []
        for t in CAL_TICKS:
            acts += stroke_actions(t, v, c)[0]
        cfg["calib_view"] = res
        _save(a.out, cfg)
        print(json.dumps(acts, separators=(",", ":")))
        return
    rb = run_jsx(jsx_readback(cfg["layer"], "construct"))
    drawn = [flatten_bezier(p["pts"], p["closed"]) for p in rb["paths"]]
    m, _, _ = match_paths({f"cal{i}": t for i, t in enumerate(CAL_TICKS)}, drawn, gate=200)
    dx, dy = icp_offset([(CAL_TICKS[int(sid[3:])], drawn[i]) for i, sid, _ in m])
    s = cfg["calib_view"]["zoom"] * c.f
    c.wx0 -= dx * s
    c.wy0 -= dy * s
    cfg["calib"] = c.__dict__
    run_jsx(jsx_name_and_prune(cfg["layer"], "construct", {}, [rb["paths"][i]["idx"] for i, _, _ in m]))
    _save(a.out, cfg)
    print(json.dumps({"ticks_read": len(m), "offset_canvas_px": [round(dx, 2), round(dy, 2)],
                      "calib": c.__dict__}))


def jsx_read_named(parent, pname, names):
    return JSX_JSON + jsx_layers(parent) + f"""
var L=sub("{pname}");var want={json.dumps(names)};var out=[];
for(var i=0;i<L.pathItems.length;i++){{var p=L.pathItems[i];for(var j=0;j<want.length;j++)if(p.name==want[j]){{var a=[];
  for(var m=0;m<p.pathPoints.length;m++){{var q=p.pathPoints[m];
    a.push([q.anchor[0],-q.anchor[1],q.leftDirection[0],-q.leftDirection[1],q.rightDirection[0],-q.rightDirection[1]]);}}
  out.push({{name:p.name,closed:p.closed,pts:a}});}}}}
J({{paths:out}});
"""


def cmd_recal(a):
    """Re-fit wx0/wy0 from the strokes of an already checked batch (absolute, not damped)."""
    cfg = _cfg(a.out)
    b = cfg["batches"][a.n]
    c = Calib(**b.get("calib_used", cfg["calib"]))   # offsets are relative to the calib the batch used
    view = b["view"]
    byid = {s["id"]: s for s in b["strokes"]}
    rb = run_jsx(jsx_read_named(cfg["layer"], b["pass"], [f"pz:{b['pass']}:{i}" for i in b["drawn"]]))
    items = [(byid[p["name"].split(":", 2)[2]]["pts"], flatten_bezier(p["pts"], p["closed"])) for p in rb["paths"]]
    dx, dy = icp_offset(items)
    s = view["zoom"] * c.f
    c.wx0 -= dx * s
    c.wy0 -= dy * s
    cfg["calib"] = c.__dict__
    _save(a.out, cfg)
    print(json.dumps({"paths": len(items), "offset_canvas_px": [round(dx, 2), round(dy, 2)], "calib": c.__dict__}))


def cmd_lint(a):
    w = lint(json.loads(Path(a.plan).read_text()))
    print("\n".join(w) if w else "clean")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Production-grade Pencil-tool sketching for Illustrator")
    sp = ap.add_subparsers(dest="cmd", required=True)
    b = sp.add_parser("build")
    b.add_argument("plan")
    b.add_argument("--out", required=True)
    b.add_argument("--calib")
    b.add_argument("--safe")
    b.set_defaults(fn=cmd_build)
    for name, fn in (("step", cmd_step), ("check", cmd_check)):
        p = sp.add_parser(name)
        p.add_argument("out")
        p.add_argument("n", type=int)
        p.set_defaults(fn=fn)
    p = sp.add_parser("next", help="check the last batch, requeue drift, step the next one (one call per batch)")
    p.add_argument("out")
    p.set_defaults(fn=cmd_next)
    p = sp.add_parser("requeue")
    p.add_argument("out")
    p.set_defaults(fn=cmd_requeue)
    p = sp.add_parser("style")
    p.add_argument("out")
    p.add_argument("--no-brushes", action="store_true")
    p.set_defaults(fn=cmd_style)
    p = sp.add_parser("calibrate")
    p.add_argument("out")
    p.add_argument("--fit", action="store_true")
    p.set_defaults(fn=cmd_calibrate)
    p = sp.add_parser("recal")
    p.add_argument("out")
    p.add_argument("n", type=int)
    p.set_defaults(fn=cmd_recal)
    p = sp.add_parser("lint")
    p.add_argument("plan")
    p.set_defaults(fn=cmd_lint)
    a = ap.parse_args(argv)
    a.fn(a)


if __name__ == "__main__":
    main()
