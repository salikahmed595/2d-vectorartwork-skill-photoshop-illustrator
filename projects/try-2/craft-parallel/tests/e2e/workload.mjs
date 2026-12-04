// A synthetic, art-shaped workload: six assets of a 1920x1080 scene, each taken through all seven stages with a
// checkpoint and an independent verdict per stage. It is a platform test, not client artwork.
import { STAGES } from '../../src/job.mjs';

export const W = 1920; export const H = 1080;

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const blob = (r, cx, cy, s, n = 6) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; const k = s * (0.7 + 0.6 * r()); return [Math.round(cx + Math.cos(a) * k), Math.round(cy + Math.sin(a) * k * 0.8)]; });
const line = (r, x, y, len, n = 4) => Array.from({ length: n }, (_, i) => [Math.round(x + (len * i) / (n - 1)), Math.round(y + (r() - 0.5) * len * 0.3)]);

export const ASSETS = [
  { asset: 'sky', app: 'vector', z: 0 },
  { asset: 'mountains', app: 'vector', z: 1 },
  { asset: 'city', app: 'vector', z: 2 },
  { asset: 'character', app: 'vector', z: 3 },
  { asset: 'title', app: 'vector', z: 4 },
  { asset: 'glow', app: 'raster', z: 5 },
];

/** The work one "agent" does on one asset for one stage: a list of tool calls. */
function stageCalls(spec, stage, r, weight) {
  const { asset } = spec;
  const calls = [];
  if (spec.app === 'raster') {
    if (stage === 'sketch') calls.push(['asset_macro', { macro: 'stage-groups' }]);
    calls.push(['asset_exec', { steps: Array.from({ length: 3 * weight }, (_, i) => ({ id: 'layer.new.layer', params: { name: `${stage} ${i + 1}` } })) }]);
    if (stage === 'effects') calls.push(['asset_macro', { macro: 'rim-glow', args: { layer: `${stage} 1`, color: '#7fd4ff', size: 24 } }]);
    if (stage === 'color-grading') calls.push(['asset_macro', { macro: 'color-grade', args: { contrast: 0.25, vibrance: 15, warmth: 8 } }]);
    return calls;
  }
  if (stage === 'sketch') calls.push(['asset_macro', { macro: 'stage-layers' }]);
  const n = weight * 6;
  for (let i = 0; i < n; i++) {
    const x = r() * (W - 200); const y = r() * (H - 100);
    if (stage === 'line-art' || stage === 'sketch') calls.push(['asset_macro', { macro: 'tapered-stroke', args: { points: line(r, x, y, 80 + r() * 200), width: stage === 'sketch' ? 2 : 4 + r() * 8, color: '#1b1b2f', name: `${asset} ${stage} ${i + 1}` } }]);
    else if (stage === 'texture' || stage === 'effects') { if (i % 6 === 0) calls.push(['asset_macro', { macro: 'scatter', args: { shape: stage === 'effects' ? 'star' : 'dot', count: 40, area: [0, 0, W, H], size: [4, 14], seed: Math.floor(r() * 1e6), minGap: 3, color: '#fff3c4', name: `${asset} ${stage} ${i + 1}` } }]); }
    else calls.push(['asset_macro', { macro: 'organic-shape', args: { points: blob(r, x + 100, y + 50, 30 + r() * 90), color: '#3a6ea5', name: `${asset} ${stage} ${i + 1}` } }]);
  }
  return calls;
}

/** One agent drawing one asset through all seven stages. verifier is a different agent name. */
export async function drawAsset(call, jobDir, spec, { weight = 3, seed = 1 } = {}) {
  const r = rng(seed * 97 + spec.z);
  await call('asset_open', { job_dir: jobDir, asset: spec.asset, app: spec.app, owner: `creator-${spec.asset}`, z: spec.z });
  for (const stage of STAGES) {
    for (const [tool, a] of stageCalls(spec, stage, r, weight)) await call(tool, { job_dir: jobDir, asset: spec.asset, ...a });
    await call('asset_checkpoint', { job_dir: jobDir, asset: spec.asset, stage });
    await call('asset_verdict', { job_dir: jobDir, asset: spec.asset, stage, verifier: `verifier-${spec.asset}`, pass: true, defects: [] });
  }
  return call('asset_preview', { job_dir: jobDir, asset: spec.asset });
}
