# Quality report: craft-parallel (2026-11-26)

## Environment
- Windows 11 Pro, 12 logical cores, Node v22.23.4
- PhotoCraft CLI 0.23.1 and VectorCraft CLI 0.24.1 (default ArtCraft install)

## Executed
`npm run test:all` (exit 0):

| Suite | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| Unit (`tests/unit`) | 44 | 44 | 0 | 0 |
| Integration, real engines (`tests/integration`) | 9 | 9 | 0 | 0 |
| E2E, real MCP server + engines (`tests/e2e`) | 3 | 3 | 0 | 0 |

## Measured parallel speed (E2E #3, `artifacts/qa/e2e-bench.json`)
The workload is 6 assets (5 vector, 1 raster) × 7 stages, with a checkpoint and an independent verdict per stage, at 1920×1080 and weight 3.

| Run | Parallel draw | One worker | Speed-up | Assemble | Peak overlap | Calls | Failed |
|---|---|---|---|---|---|---|---|
| Final (11:43 UTC) | 4408 ms | 12681 ms | **2.88×** | 2459 ms | 6 | 549 | 0 |
| Earlier | 4594 ms | 12188 ms | 2.65× | 2562 ms | 6 | 549 | 0 |
| Earlier | 5275 ms | 14382 ms | 2.73× | n/a | 6 | 549 | 0 |

These are three runs of a synthetic stress workload on one machine. They are not a forecast for real client artwork,
which has fewer and heavier calls per asset.

## Not executed / not covered
- **A live run with real Claude subagents** (creator and verifier agents calling the server) has not been done.
  The E2E test simulates six agents with concurrent MCP clients.
- **Artistic quality.** `artifacts/qa/e2e-parallel-artwork.png` is a synthetic stress image (overlapping macro
  shapes). It proves layering and assembly, not taste.
- **Load beyond 6 concurrent assets or 16 sessions** has not been run.
- **Security scope.** The guard was checked against the refused-command list in the tests. It has not been
  fuzzed against unknown future engine commands. New engine commands are allowed unless they match a rule.

## Findings
| Priority | Area | Problem | Fix / next check |
|---|---|---|---|
| P2 | Verifier independence | It is name-based only; the server can't tell whether two names are two agents. | The orchestrator starts verifiers as separate subagents (skill §3). A signed verifier token could come later. |
| P2 | Guard is a deny list | Future engine versions may add commands that need refusing. | Re-run `commands_find` for new ids after each ArtCraft update; add regexes plus guard tests. |
| P3 | Live agent run | Only simulated agents so far. | Run one real job through the skill with subagents and record `pool_stats`. |
