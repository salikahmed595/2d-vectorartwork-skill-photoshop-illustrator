# craft-parallel

This is an MCP server that lets **several agents draw one artwork at the same time** in PhotoCraft and VectorCraft
(ArtCraft, Apache-2.0). It wraps the installed headless CLIs (route 1) and adds our own drawing features through
VectorCraft's script engine and PhotoCraft command recipes (route 2). The ArtCraft source is not forked.

How agents use it inside the master orchestration: `../skills/craft-parallel-artwork/SKILL.md`.

## Why
The stock `photocraft` / `vectorcraft` MCP servers keep one open document per process, so agents sharing them
take turns or overwrite each other. Here:

- **One engine process per asset.** It runs in its own folder with read/write roots confined to it. Assets run side by side.
- **Scheduler.** Calls for one asset run in order; a global worker limit (default cores − 2, 2..8) caps load.
- **Session pool.** Above `--max-sessions`, the least recently used idle asset is saved and closed. It reopens from its work file on the next call.
- **Production rules in code.** A guard layer sits in front of the engines' own confinement.
- **Job registry.** It tracks the seven stages, checkpoints and independent verdicts, and gates final assembly.
- **Assembly.** It produces one layered PSD, with each asset as a named Smart Object in z order.

## Setup
Requires Node 20+, PhotoCraft 0.23+ and VectorCraft 0.24+ (headless CLIs). There are no npm dependencies.
```powershell
claude mcp add craft-parallel --scope user -- node "<this folder>\bin\craft-parallel.mjs" --jobs-root "<jobs folder>"
```
| Flag | Default | Meaning |
|---|---|---|
| `--jobs-root` | (required) | Every job must live under it. |
| `--concurrency` | min(8, cores − 2), at least 2 | Engine calls running at once. |
| `--max-sessions` | 12 | Open engine processes before LRU eviction. |

Environment variables:
- `CRAFT_PHOTOCRAFT_CLI` / `CRAFT_VECTORCRAFT_CLI` override engine discovery. Otherwise the server reads `~/.claude.json` mcpServers, then the default ArtCraft install.
- `CRAFT_CALL_TIMEOUT_MS` sets the per-call timeout (default 120000).
- `LUMORA_MAX_STAGE_CORRECTIONS` sets the corrections allowed per stage (default 6).

## Tools
| Tool | What it does |
|---|---|
| `job_create` | Makes a job folder (brief/, concepts/, library/, assets/, output/) with a canvas size. |
| `asset_open` | Opens or resumes one asset: `app` vector or raster, `owner`, `z`. |
| `asset_exec` | Runs engine command steps on one asset, after the guard checks them. |
| `asset_macro` | Runs one of our macros on one asset. |
| `asset_place` | Raster only. Places a library file or another asset's export as a Smart Object, never from `concepts/`. |
| `asset_preview` | Exports the asset (SVG or PSD) and a PNG to look at. |
| `asset_checkpoint` | Saves the native file and a PNG for a stage into `checkpoints/<stage>/run-N`. |
| `asset_verdict` | Records an independent verifier's verdict with structured defects. |
| `asset_close` | Saves and closes the asset's engine. |
| `job_status` | Reports stages, verdicts, corrections and readiness. |
| `job_assemble` | Builds `output/artwork.psd` + `.png` when everything has passed (`draft: true` for an internal look). |
| `macro_list` | Lists our macros. |
| `commands_find` | Searches each engine's command catalogue. |
| `pool_stats` | Reports concurrency, active, queued, peak, completed, failed and busy ms. |

## Macros (route 2)
- **Vector** (`src/macros/vectorcraft/*.js`). These also work as File › Scripts in the VectorCraft app:
  - `tapered-stroke`
  - `organic-shape`
  - `scatter`
  - `pixel-grid`
  - `stage-layers`
- **Raster** (PhotoCraft command recipes in `src/macros/index.mjs`):
  - `stage-groups`
  - `color-grade`
  - `rim-glow`

## Refused by the guard
- tracing and AI generation
- UI driving
- plug-in management
- raw `script.run`
- folder automation (photomerge, batch, droplets)
- `file.place` / `file.import` outside `asset_place`
- any path outside the asset folder
- placing from `concepts/`
- a verdict from the asset's owner
- a pass that still lists critical or major defects
- final assembly before every stage has passed

## Tests
```powershell
npm test
```
```powershell
npm run test:all
```
- Unit tests use no engines.
- Integration tests use the real engines.
- The E2E test runs six agents at once through the real MCP server.
- `npm run bench` runs only the E2E file and writes `artifacts/qa/e2e-bench.json`.

Results and measured numbers: `docs/qa/quality-report.md`.

## Limits (stated honestly)
- **Verifier independence is name-based.** The server refuses `verifier == owner`, but it can't prove two names
  are two different agents. The orchestrator has to start verifiers as separate subagents.
- **No WASM plug-ins.** Both apps support them, but no Rust/WASM toolchain is installed. Route 2 uses VectorCraft
  scripts and PhotoCraft command recipes instead.
- **Speed-up depends on the machine.** The speed-up measured on this 12-core machine with a synthetic workload does
  not promise the same gain for real artwork.
- **Not wired into studio-frontend yet.** It lives in `projects/try-2` by the try-2 rule.
- **Stage and verdict counts don't prove quality.** Artistic quality is still judged by verifiers and the designer.
