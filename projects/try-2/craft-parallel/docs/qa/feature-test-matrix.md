# Feature → test matrix (craft-parallel)

| ID | Persona / goal | Slice | Acceptance criteria | Unit | Integration (real engines) | E2E (real MCP server) | Status |
|---|---|---|---|---|---|---|---|
| F-01 | Orchestrator runs several creators at once | Scheduler + one engine per asset | Different assets overlap; one asset's calls stay in order; failures don't block a key | pool.test (Limiter, KeyedSerial, Scheduler) | engines.test (separate sessions) | parallel-artwork #1 (peak ≥ 4, 0 failed) | VERIFIED |
| F-02 | Many assets on a small machine | LRU session pool | Idle assets are saved, closed and resumed from the work file; an error when all are busy | service.test (eviction, resume) | engines.test (open/save/reopen) | parallel-artwork #1 (6 sessions) | VERIFIED |
| F-03 | Studio rules can't be bypassed | Guard | Tracing, AI, UI, plug-in, raw script, folder automation, escape paths and placing the concept are refused | guard.test | n/a (pure) | parallel-artwork #2 over MCP | VERIFIED |
| F-04 | Seven stages with independent QA | Job registry | Checkpoints per run; owner can't verify; no pass with critical/major; escalates after 6 | job.test | n/a (file system) | parallel-artwork #1 and #2 | VERIFIED |
| F-05 | Final layered deliverable | job_assemble | Refused until ready; one named Smart Object per asset in z order; no empty base layer; correct size | service.test (FakeSession) | engines.test (place + save PSD) | parallel-artwork #1 (`photocraft-cli info`) | VERIFIED |
| F-06 | Vector line art with intent | tapered-stroke | Cubic outline, tapered tips, named; bad input gives a clear error and no change | macros.test (vm) | macros.test (real script engine) | used by workload | VERIFIED |
| F-07 | Organic forms | organic-shape | Closed, one cubic per point, tension limits | macros.test | macros.test | used by workload | VERIFIED |
| F-08 | Varied repeats | scatter | Seeded, minimum gap, varied, grouped and named; works without `Math.imul` | macros.test | macros.test | used by workload | VERIFIED |
| F-09 | Pixel art as vectors | pixel-grid | Runs merged; one compound path per colour; named; validation | macros.test | macros.test (Coin, 16 paths) | not in workload | VERIFIED (unit + integration) |
| F-10 | Raster stage set-up and grade | stage-groups, color-grade, rim-glow | Named groups and adjustment layers; argument limits | macros.test | macros.test (real PhotoCraft) | used by workload | VERIFIED |
| F-11 | Parallel is actually faster | Whole stack | The same workload is clearly faster than one worker | n/a | n/a | parallel-artwork #3 (speed-up > 1.5) | VERIFIED on this machine |
| F-12 | Agents follow the right skills | craft-parallel-artwork SKILL.md + vendored skills | Licences kept, AI-generation parts excluded or forbidden | n/a (docs) | n/a | n/a | NOT VERIFIED by a live agent run |
