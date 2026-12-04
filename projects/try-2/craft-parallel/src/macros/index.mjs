/**
 * Our own drawing features (route 2).
 *   Vector macros: JavaScript files run inside VectorCraft through its script engine (script.run, given the
 *   source text so no file read is needed). The same files work in the VectorCraft app via File › Scripts.
 *   Raster macros: PhotoCraft command recipes, checked by the guard like any other batch.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const vfile = (n) => path.join(here, 'vectorcraft', `${n}.js`);

export const STAGE_LAYERS = ['Sketch', 'Line Art', 'Color Fill', 'Texture', 'Shadows & Highlights', 'Effects', 'Color Grading'];

export const VECTOR_MACROS = {
  'tapered-stroke': { app: 'vector', file: vfile('tapered-stroke'), description: 'Line art as a filled stroke that swells in the middle and tapers to fine tips (cubic curves only). args: points [[x,y]…], width, taper? [start,end], color?, name?' },
  'organic-shape': { app: 'vector', file: vfile('organic-shape'), description: 'An organic closed form (tail, leaf, cloud, hair lock) through 3+ control points, one smooth cubic per point. args: points, tension? 0.2–2, color?, name?' },
  scatter: { app: 'vector', file: vfile('scatter'), description: 'Seeded scatter of individually varied stars, petals or dots with a minimum gap, grouped and named. args: shape, count, area [x,y,w,h], size [min,max], seed?, minGap?, color?, name?' },
  'pixel-grid': { app: 'vector', file: vfile('pixel-grid'), description: 'Pixel art drawn as vectors from rows of palette keys: runs merged, one named compound path per colour, grouped. args: rows ["..aab", …], palette {a: "#rrggbb"}, cell px, origin? [x,y], name?' },
  'stage-layers': { app: 'vector', file: vfile('stage-layers'), description: 'Creates the seven production stage layers (Sketch … Color Grading), bottom to top. args: none' },
};

const num = (v) => typeof v === 'number' && Number.isFinite(v);
function range(name, v, lo, hi, dflt) {
  if (v === undefined) return dflt;
  if (!num(v) || v < lo || v > hi) throw new Error(`${name} must be a number from ${lo} to ${hi}`);
  return v;
}
const HEX = /^#[0-9a-fA-F]{6}$/;
function color(name, v, dflt) {
  if (v === undefined) return dflt;
  if (typeof v !== 'string' || !HEX.test(v)) throw new Error(`${name} must be #rrggbb`);
  return v;
}

export const RASTER_MACROS = {
  'stage-groups': {
    app: 'raster',
    description: 'Creates the seven production stage layer groups (Sketch … Color Grading). args: none',
    build: () => STAGE_LAYERS.map((name) => ({ id: 'layer.new.group', params: { name } })),
  },
  'color-grade': {
    app: 'raster',
    description: 'Non-destructive grade as named adjustment layers: S-curve contrast, vibrance, warmth. args: contrast? 0–1, vibrance? -100–100, warmth? -100–100',
    build: (a = {}) => {
      const c = range('contrast', a.contrast, 0, 1, 0.15);
      const vib = range('vibrance', a.vibrance, -100, 100, 10);
      const warm = range('warmth', a.warmth, -100, 100, 0);
      const lo = Math.round(64 - 32 * c); const hi = Math.round(192 + 31 * c);
      return [
        { id: 'layer.newAdjustmentLayer.curves', params: { name: 'Grade - Curves', points: [[0, 0], [64, lo], [192, hi], [255, 255]] } },
        { id: 'layer.newAdjustmentLayer.vibrance', params: { name: 'Grade - Vibrance', vibrance: vib, saturation: 0 } },
        { id: 'layer.newAdjustmentLayer.colorBalance', params: { name: 'Grade - Warmth', midtones: [warm, 0, -warm], shadows: [0, 0, 0], highlights: [0, 0, 0] } },
      ];
    },
  },
  'rim-glow': {
    app: 'raster',
    description: 'A controlled outer glow on one named layer (rim light / magic edge). args: layer (name), color? #rrggbb, size? 1–250 px, opacity? 0–100, spread? 0–100',
    build: (a = {}) => {
      if (typeof a.layer !== 'string' || !a.layer.trim()) throw new Error('layer (the layer name to glow) is required');
      return [
        { id: 'layer.select', params: { name: a.layer } },
        { id: 'layer.layerStyle.outerGlow', params: { color: color('color', a.color, '#ffffff'), size: range('size', a.size, 1, 250, 16), opacity: range('opacity', a.opacity, 0, 100, 70), spread: range('spread', a.spread, 0, 100, 10), technique: 'softer' } },
      ];
    },
  },
};

export function rasterSteps(name, args) {
  const m = RASTER_MACROS[name];
  if (!m) throw new Error(`unknown raster macro "${name}"; macros: ${Object.keys(RASTER_MACROS).join(', ')}`);
  return m.build(args ?? {});
}

export function macroList() {
  return [...Object.entries(VECTOR_MACROS), ...Object.entries(RASTER_MACROS)].map(([name, m]) => ({ name, app: m.app, description: m.description }));
}
