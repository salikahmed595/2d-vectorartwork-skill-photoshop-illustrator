/**
 * Production-rule guard. Pure functions, no I/O.
 *
 * Every batch an agent sends goes through checkSteps before it reaches an engine:
 *   - no tracing, no AI generation, no driving an app window, no plug-in installs, no raw scripts
 *     (our own vetted macros run scripts; agents do not);
 *   - every path-like parameter stays inside the asset's own folder, so parallel agents cannot touch
 *     each other's assets;
 *   - placing a file goes through checkPlacement: only another asset's export or the licence-checked
 *     library may be placed, never the AI concept (it is reference only).
 * The engines confine files too (--automation-read-root / --automation-write-root); this is the second layer.
 */
import path from 'node:path';

export class GuardError extends Error {
  constructor(message) { super(message); this.name = 'GuardError'; }
}

export const MAX_STEPS = 5000;

/** Command ids an agent may never run, with the reason it is told. */
const DENIED = [
  [/imagetrace|batchtrace/i, 'tracing is not allowed in production: draw the shapes by hand'],
  [/generative|neural/i, 'AI generation is not allowed in production (concept only)'],
  [/^ui\./, 'driving the app window is not allowed: the run is headless'],
  [/^plugin\.(install|remove|reload|safeMode|setEnabled|clearCache)$/, 'plug-ins are installed by a person, not by an agent'],
  [/^script\.(run|stop|engine\.drop)$/, 'raw scripts are not allowed: use asset_macro for our vetted macros'],
  [/^file\.automate\.(photomerge|mergeToHdrPro|batch|createDroplet|runDroplet)$/, 'folder automation is not allowed inside an asset'],
  [/^file\.place|placeEmbedded|placeLinked|^file\.import/i, 'use asset_place to place files (it checks where they come from)'],
];

/** Parameter keys that name files or folders, at any depth. */
const PATH_KEYS = new Set(['path', 'paths', 'file', 'files', 'folder', 'destinationFolder', 'dir', 'directory', 'input', 'output', 'src']);

const ASSET_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const isValidAssetId = (id) => typeof id === 'string' && ASSET_ID.test(id);

/** Resolve p against root and refuse anything that lands outside root. */
export function resolveInside(root, p) {
  if (typeof p !== 'string' || p.trim() === '') throw new GuardError('a path is empty');
  if (p.includes('\0')) throw new GuardError('a path contains a NUL byte');
  const base = path.resolve(root);
  const abs = path.resolve(base, p);
  const rel = path.relative(base, abs);
  if (rel === '') return abs;
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new GuardError(`path "${p}" is outside the allowed folder`);
  return abs;
}

function checkPaths(value, root) {
  if (Array.isArray(value)) { value.forEach((v) => checkPaths(v, root)); return; }
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    if (PATH_KEYS.has(k)) {
      const list = Array.isArray(v) ? v : [v];
      for (const item of list) if (typeof item === 'string') resolveInside(root, item);
    }
    if (v && typeof v === 'object') checkPaths(v, root);
  }
}

/**
 * Validate a batch of engine steps for one asset. Returns the steps unchanged when they pass.
 * @param {Array<{id: string, params?: object}>} steps
 * @param {{root: string}} opts  root: the asset's folder
 */
export function checkSteps(steps, { root }) {
  if (!Array.isArray(steps) || steps.length === 0) throw new GuardError('steps must be a non-empty list of {id, params}');
  if (steps.length > MAX_STEPS) throw new GuardError(`at most ${MAX_STEPS} steps per call (got ${steps.length}); split the batch`);
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id.trim()) throw new GuardError(`step ${i}: id is missing`);
    if (s.params !== undefined && (s.params === null || typeof s.params !== 'object' || Array.isArray(s.params))) {
      throw new GuardError(`step ${i} (${s.id}): params must be an object`);
    }
    for (const [re, why] of DENIED) if (re.test(s.id)) throw new GuardError(`step ${i} (${s.id}): ${why}`);
    checkPaths(s.params ?? {}, root);
  });
  return steps;
}

/**
 * A file an asset may place: another asset's export (assets/<id>/export/<file>) or the licensed library
 * (library/...). Returns the absolute path.
 */
export function checkPlacement(jobDir, p) {
  const abs = resolveInside(jobDir, p);
  const parts = path.relative(path.resolve(jobDir), abs).split(path.sep);
  if (parts[0] === 'concepts') throw new GuardError('the concept is reference only and is never placed in production');
  if (parts[0] === 'library' && parts.length >= 2) return abs;
  if (parts[0] === 'assets' && parts.length === 4 && parts[2] === 'export' && isValidAssetId(parts[1])) return abs;
  throw new GuardError(`"${p}" cannot be placed: only another asset's export (assets/<id>/export/…) or the licensed library (library/…)`);
}
