---
name: craft-parallel-artwork
description: Produce one artwork with several agents drawing at the same time in PhotoCraft + VectorCraft through the craft-parallel MCP server (one engine session per asset, a worker pool, our drawing macros, production rules enforced in code). Use in the production phase of universal-artwork-production-agent when the engine is PhotoCraft/VectorCraft and the job has more than one asset (thumbnails, posters, PFPs, characters, logos, emotes, banners, overlays, VTuber art, backgrounds). Also maps the vendored open-source design skills to each category and says what to ignore in them.
---

# Parallel artwork in PhotoCraft + VectorCraft

This skill runs **inside** `skill/universal-artwork-production-agent/SKILL.md` (the master orchestration). The
master wins any conflict. Brief, style contract, AI concept (reference only), concept QA and **designer approval**
all happen first. This skill covers what comes after approval: native production with parallel agents.

## 1. Why this exists
The stock `photocraft` / `vectorcraft` MCP servers hold one open document per process, and every agent in a
session shares that process, so two agents drawing at once overwrite each other. `craft-parallel` gives every
asset its own engine process, confined to its own folder. Different assets run side by side; one asset's
calls run in order. Measured on this machine (12 cores): 6 assets × 7 stages, 549 tool calls, in **4.4–5.3 s
in parallel vs 12.2–14.4 s with one worker (2.65–2.88× faster over three runs)**. See `../../craft-parallel/docs/qa/quality-report.md`.

## 2. Setup (once)
Register the server with Claude Code (a person runs this; it changes their config):
```powershell
claude mcp add craft-parallel --scope user -- node "D:\Salik\vector artowork skill salik photoshop and illustrator\projects\try-2\craft-parallel\bin\craft-parallel.mjs" --jobs-root "D:\Salik\vector artowork skill salik photoshop and illustrator\projects\try-2\work"
```
Options: `--concurrency N` (default: cores − 2, between 2 and 8), `--max-sessions N` (default 12; the least
recently used idle asset is saved and closed above it, and reopens on demand). Engines are found via
`CRAFT_PHOTOCRAFT_CLI` / `CRAFT_VECTORCRAFT_CLI`, `~/.claude.json`, or the default ArtCraft install.

## 3. Roles (Planner → parallel Creators → independent Verifiers)
- **Orchestrator (you, the main agent).** Owns the brief, the approved concept and the style contract. Creates the
  job, splits the artwork into assets, and starts one creator subagent per asset. It never draws an asset
  itself while that asset's creator is working.
- **Creator agents, one per asset.** Each gets ONLY: the job folder, its asset id(s), the style contract, the
  asset's part of the approved concept (described in words plus its region), and this skill. Owner name =
  `creator-<asset>`. It touches only its own asset ids.
- **Verifier agents.** These are separate subagents with fresh context and read-only intent. Each reads a checkpoint PNG (whole
  canvas + zoomed crop), compares it with the brief, the style contract and the concept, and records
  `asset_verdict`. A verifier is never the asset's owner; the server refuses that.
- **Limits.** At most `concurrency` creators drawing at once. At most 6 corrections per stage, and two corrections that don't reduce the
  critical/major defect count escalate to a human (master orchestration). No agent loops without a
  termination condition.

## 4. The loop
```
job_create {job_dir, width, height, title}
  └─ per asset, IN PARALLEL (one creator each):
       asset_open {asset, app: vector|raster, owner: "creator-<asset>", z}
       for stage in sketch, line-art, color-fill, texture, shadows-highlights, effects, color-grading:
          draw   → asset_exec {steps} / asset_macro {macro, args}
          look   → asset_preview → Read the PNG; fix what is wrong before going on
          save   → asset_checkpoint {stage}
          verify → (verifier agent) asset_verdict {stage, verifier, pass, defects[]}
          failed → creator fixes exactly the listed defects, new checkpoint, new verdict
       asset_preview  (final export of the asset)
  └─ job_status (must say ready: true)
  └─ job_assemble {job_dir}   → output/artwork.psd + .png, one named Smart Object layer per asset, z order
  └─ final QA (master rubric, hard gates) → designer final approval → export
```
- **Dependencies.** A raster asset that places another asset's export (for example a glow layer over the character)
  waits until that asset has run `asset_preview`. Then it calls `asset_place {file: "assets/<id>/export/<id>.svg"}`.
  Everything else is independent and starts at once.
- **Splitting assets.** Split by what can be drawn independently and stacked: background → midground → main
  subject(s) → props → title → effects/grade. Give each a `z` (0 = bottom). Small jobs (one PFP) can still
  split background / character / title / glow.
- `job_assemble {draft: true}` gives an internal look before every stage has passed. It is marked DRAFT and is
  never a deliverable.

## 5. Tools and macros
- `commands_find {app, filter}` finds engine command ids and their parameters before you guess.
  `asset_exec` runs them in order (relative paths resolve inside the asset folder).
- Vector macros (our features, which run inside VectorCraft's script engine):
  - `tapered-stroke {points, width, taper?, color?, name?}` draws line art with intent: it swells in the middle and tapers to fine tips, using only cubic curves.
  - `organic-shape {points (3+), tension?, color?, name?}` draws tails, leaves, hair locks, clouds and flames with one cubic per point. Use it instead of primitives.
  - `scatter {shape: star|petal|dot, count, area, size, seed?, minGap?, color?, name?}` places individually varied repeats, seeded, without clumping.
  - `pixel-grid {rows, palette, cell, origin?, name?}` draws pixel art as vectors, with one named compound path per colour.
  - `stage-layers` creates the seven stage layers.
- Raster macros (PhotoCraft):
  - `stage-groups` creates the seven stage groups.
  - `color-grade {contrast?, vibrance?, warmth?}` adds named adjustment layers.
  - `rim-glow {layer, color?, size?, opacity?, spread?}` adds a glow to one named layer.
- The same `.js` macro files work for designers in the VectorCraft app (File › Scripts).

## 6. Enforced by the server (you cannot bypass these; do not try)
The server refuses each of these:
- tracing (`imageTrace`, `batchtrace`) and AI generation (`generative`, `neural`)
- UI driving (`ui.*`), plug-in installs and raw `script.run`
- folder automation, and file placement outside `asset_place`
- any path outside the asset's own folder
- placing anything from `concepts/`, because the concept is reference only
- a verdict from the asset's owner, and a pass with a critical or major defect
- final assembly before every stage of every asset has passed

The engines also confine file access themselves (read and write roots), as a second layer. The independence
check compares names only: the orchestrator must really start verifiers as separate agents.

## 7. Category → skills
Use the in-house skills first. The vendored ones (in `../vendor/`, unchanged upstream text) add depth.

| Category | In-house | Vendored references |
|---|---|---|
| Thumbnails, banners, posters | 2d-artwork-photoshop-illustrator | layout-composition, typography, typography-expert, color-expert, canvas-design (composition only), theme-factory |
| PFPs, characters, VTuber art | 2d-pfp, vtuber-master, 2d-vector-salik | color-expert (palettes, light), pixel-art-studio (pixel PFPs only) |
| Logos, esports marks | 2d-vector-salik | logo-design, icon-design, ink, color-palette |
| Emotes, badges, icons | 2d-pfp | pixel-art-studio, ink, icon-design |
| Overlays, panels | 2d-artwork-photoshop-illustrator | layout-composition, ink, theme-factory |
| Backgrounds, textures | 2d-vector-salik | algorithmic-art (ideas only), color-expert |

No open-source skill teaches character construction, line art, cel shading or anatomy without AI generation. The
in-house skills are the only source for those.

## 8. How to use each vendored skill here (take / ignore / engine)
- **logo-design** (MIT). Take its process (brief → mark type → black-first construction → optical refinement →
  16 px and one-colour tests → variants) and its principles. Ignore its scripts (not vendored) and its logo
  library (excluded: trademarks). Engine: VectorCraft, with `organic-shape` or `asset_exec path.create {d}` for
  marks. Test small sizes by reading the `asset_preview` PNG at thumbnail scale.
- **pixel-art-studio** (MIT). Take palettes, hue-shifted ramps, outlines, light direction, sharp edges, animation
  notes and validations. **Never use its "Hybrid pipeline" section** (image-model output then cleanup). It is
  forbidden here, and its `cleanup.md` was not vendored. Its Pillow scripts were not vendored. Engine:
  `pixel-grid`.
- **color-expert** (CC-BY-4.0, by meodai; keep the credit). Take OKLCH ramps, harmony, contrast for text on
  thumbnails, and palettes. Engine: `paint.setFill` colours, `color-grade`.
- **canvas-design** (Apache-2.0, Anthropic). Take "write the design philosophy first" (it feeds the style
  contract) and its composition restraint. Ignore its code-rendered PNG/PDF output: we draw in the engines.
- **algorithmic-art** (Apache-2.0, Anthropic). Take ideas for flow fields, noise and particles in backgrounds and
  textures. Compute the geometry yourself and draw it with `asset_exec path.create {d}` or `scatter`. Ignore
  p5.js output.
- **theme-factory** (Apache-2.0, Anthropic). Use its colour and font pairings as starting points for the style
  contract.
- **ink** (MIT). Take icon grids, stroke and corner consistency, sprite sheets and SVG optimisation. Engine:
  VectorCraft, then export SVG with `asset_preview`.
- **typography-expert** (MIT) and **typography** (MIT). Take typeface choice and pairing by mood, and type scales.
  Fonts must be licence-checked; use the design-assets MCP and put them in `library/`. Find text commands with
  `commands_find {app: "vector", filter: "type"}`.
- **icon-design**, **color-palette**, **layout-composition** (MIT). Take keyline grids, palette steps, hierarchy
  and eye path. Ignore their web, CSS and token parts.

## 9. Honest reporting
Report each asset's stages, verdicts, corrections and escalations from `job_status`, and the pool numbers from
`pool_stats`. A render that exists is not a pass. If an engine command is unsupported, say so. Never fake it with a
raster shortcut. Never claim a speed-up you did not measure on this job.
