# PROJECT-CONTEXT.md: the whole project in one file

**Snapshot taken 2026-12-04.** This is the single handoff file for the Quixotic Creatives 2D artwork platform
(the skills, the Adobe connector and the Lumora studio app). Read it first in any new Claude account or machine, and
you can continue exactly where the last session stopped.

> **For Claude in a new account:** read this whole file before doing anything. Section 13 lists the user's standing
> rules (they override your defaults). Section 15 is the current to-do. Then verify against git (`git log`,
> `git status` in both repos), because the code is the source of truth and this file is a snapshot.

---

## 1. What this project is, in one paragraph
A design studio (Quixotic Creatives) makes 2D artwork for streamers and gamers: PFPs, emotes, overlays, logos,
VTuber art, thumbnails and banners. The project automates production **without generated pixels in the final files**.
A designer writes a brief in **Lumora** (a local web app). Claude makes three SVG thumbnails, the designer picks one,
and then a Claude Code agent **redraws it natively** in Adobe Illustrator and Photoshop (or PhotoCraft + VectorCraft),
pass by pass, with a designer approval gate after each pass. It delivers layered, human-editable PSD, AI, EPS and PNG
files plus a sketch → line art → colour breakdown for the client. Everything runs on one PC with the owner's Claude
subscription: no API keys and no paid image APIs.

## 2. People and roles
- **Owner / user:** Salik (GitHub `salikahmed595`). Builds the platform and works as the designer. Writes in quick,
  informal English; prefers plain-language explanations and diagrams.
- **Boss:** reviews the workflow and changed it on 2026-11-30 (the current flow, section 5). A review page with
  options for the boss's input was made (`docs/workflow-review.html`, section 12).
- **Designer:** approves the thumbnail and gates 1–4 inside Lumora. Today this is the same person as the owner.
- **Client:** gives the brief and references. Not yet part of any approval step (open question, section 14).

## 3. Repositories and folder layout
Two git repositories, one inside the other:

| Repo | Remote | Local path | Branch |
|---|---|---|---|
| Skill repo (parent) | `https://github.com/salikahmed595/2d-vectorartwork-skill-photoshop-illustrator` | `D:\Salik\vector artowork skill salik photoshop and illustrator\` | `main` |
| Lumora app (submodule) | `https://github.com/salikahmed595/designer-software` | `...\studio-frontend\` | `main` |

**Run git for the app from inside `studio-frontend/`.** The parent tracks it as a submodule pointer.

```
<repo root>/
  CLAUDE.md                       project rules: every design job follows the master orchestration
  PROJECT-CONTEXT.md              this file
  README.md                       install + use; house style (Mango, Cat Mage v7)
  install.ps1                     copies skill/* to ~/.claude/skills, makes the connector venv, registers MCP servers
  .claude/launch.json             "studio-dev" preview config (npm --prefix studio-frontend run dev, port 5173)
  skill/                          the skills shipped with the repo (section 9)
    universal-artwork-production-agent/   MASTER ORCHESTRATION (section 5); §0 = the current studio flow
    2d-artwork-photoshop-illustrator/     default drawing skill of the app
    2d-pfp/  vtuber-master/  2d-vector-salik/  2dvector-photoshop-illustrator-salik/  hand-made/
  adobe-connector/                cli-anything-photoshop / cli-anything-illustrator: CLIs + MCP servers running JSX by COM
    _shared/jsx_backend.py        shared backend (synced into both apps by sync_shared.py)
    photoshop/ illustrator/       agent-harness packages; tests/
  studio-frontend/                Lumora (React 18 + Vite 6 + TypeScript + Tailwind; local Node "bridge" server)
  docs/workflow-review.html       boss review page for the workflow (untracked, see section 15)
  projects/
    mango-pfp/  cat-pfp/          house-style reference projects (cat-pfp/HANDOFF.md has that history)
    try-2/                        26 Nov 2026 experiments: craft-parallel MCP server (several agents draw one artwork
                                  in PhotoCraft + VectorCraft), its skill, vendored design skills (untracked)
```

### Lumora app layout (`studio-frontend/`)
- `src/state/`: pure logic, unit-tested.
  - `flow.ts`: screens and the brief reducer.
  - `catalog.ts`: 40 artwork types.
  - `styles.ts`: 16 art styles.
  - `engines.ts`: Adobe vs Craft.
  - `orchestration.ts`: states, permissions, concept QA, asset registry, verdicts.
  - `production.ts`: job contract, skill routing, agent prompt, result judging.
  - `brief-refine.ts`, `plan.ts`, `quality.ts`: universal craft rules.
  - `feedback.ts`, `job-settings.ts`, `studio-live.ts`, `agent-screen.ts`.
- `src/glass/`: UI.
  - `pages.tsx`: screen 1.
  - `Produce.tsx`: brief and jobs.
  - `Orchestration.tsx`: gates.
  - `RefinePanel`, `PlanPanel`, `LiveJob`, `LiveDock`, `AgentScreen`, `JobControls`, `Skills`, `Feedback`, `Usage`,
    `Handmade`, `Thumb`, `ui`.
- `server/`: the local bridge (Vite plugin, `plugin.ts`).
  - `orchestrator.ts`: runs the state machine.
  - `agents.ts`: real Claude workers. `mock-runner.ts`: demo workers.
  - `gate.ts` + `production-guard.mjs`: production sandbox.
  - `structure.ts`: Illustrator structure check.
  - `preview.ts`, `raster.ts`: SVG sanitise, merge and rasterise.
  - `refiner.ts`, `rules.ts`.
  - `accounts.ts`: credential stripping, subscription-only.
  - `limits.ts`, `usage.ts`, `models.ts`.
  - `feedback.ts`, `skill-improve.ts`, `improver.ts`.
  - `adobe.ts`, `adobe-live.ts`, `craft.ts`, `capture.ps1`: live window grab.
  - `hands-off.ts/.ps1`: pauses when the designer touches the Adobe app.
  - `screens.ts/.ps1`: agent monitor.
  - `local-only.ts`: localhost hardening.
  - `files.ts`, `jobs-http.ts`, `assets.ts`, `readiness.ts`, `process.ts`, `kill.ts`.
- `production/`: runtime config and data.
  - Config: `rules.md`, `skills.json`, `models.json`, `agent-screen.json`, `brief-presets.json` (optional).
  - Data: `usage.jsonl`, `feedback/`, `proposals/`, `jobs/`. **`jobs/` holds client data and is never committed.**
- `launcher/`: `Lumora.ps1` (one-click start, refuses if API keys are set), `LumoraLib.ps1`, `Create-Shortcut.ps1`,
  `Make-Icon.ps1`, `lumora.ico`.
- `mcp/design-assets/`: free licence-checked assets MCP (Iconify, Fontsource, Poly Haven, Art Institute of Chicago).
- `docs/`: `local-studio-plan.md`, `two-monitor-plan.md`, `agent-screen-brief.md`, `asset-platforms.md`.
- `thumbnails/` (56 SVG cards), `scripts/make-thumbnails.mjs`, `e2e/` (Playwright), `README.md` (the full app manual).

## 4. Setting up on a new machine or account
1. Requirements:
   - Windows.
   - Adobe Photoshop **2023 (v24)** and Illustrator **2024 (v28)**. See the version note in section 15: docs and
     `install.ps1` still say Illustrator 2022.
   - Node.js, Python 3.10+, Pillow.
   - Claude Code CLI (`irm https://claude.ai/install.ps1 | iex`, then `claude` once to sign in with the subscription).
2. Clone:
   ```powershell
   git clone --recursive https://github.com/salikahmed595/2d-vectorartwork-skill-photoshop-illustrator.git
   ```
   If you cloned without `--recursive`, run `git submodule update --init`.
3. Run `powershell -ExecutionPolicy Bypass -File .\install.ps1`. It:
   - copies the skills (backing up existing ones);
   - builds `adobe-connector\.venv`;
   - checks the apps;
   - registers the `photoshop` and `illustrator` MCP servers with `--allowed-root %USERPROFILE%` (plus
     `studio-frontend\production\jobs` when the repo is outside the user folder).
4. **Skills not in the repo:** `production/skills.json` routes styles to `artstyle-anime-manga`,
   `artstyle-semi-real-pastel-anime`, `artstyle-semi-realistic`, `artstyle-chibi-sd`, `artstyle-cartoon-vector`,
   `artstyle-pixel-art`, `artstyle-digital-painting-concept` and `artstyle-viking-medieval`. These live only in
   `~/.claude/skills/` on the old PC. Copy them over (or add them to `skill/`), or Lumora refuses those jobs with
   "not installed".
5. Optional engine: PhotoCraft + VectorCraft, registered as MCP servers `photocraft` and `vectorcraft`.
6. Start Lumora: double-click the **Lumora** desktop shortcut (make it with `launcher\Create-Shortcut.ps1`), or run
   `cd studio-frontend; npm install; npm run dev` and open http://127.0.0.1:5173.
7. Subscription only:
   - Unset `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` and any `apiKeyHelper`.
   - Keep **usage credits OFF** on claude.ai (Settings → Usage).
8. Tests:
   - `npm test`: vitest unit + integration.
   - `npm run e2e`: Playwright, demo runner.
   - `npm run typecheck`.
   - `npm run test:assets`: live asset sources.
   - Connector: `pytest` under `adobe-connector/`.

## 5. The master orchestration (current studio flow, adopted 2026-11-30)
Source of truth: `skill/universal-artwork-production-agent/SKILL.md` **§0**. It overrides the older sections of that
file. The project `CLAUDE.md` makes it mandatory for **every** design job, with no shortcuts. Style skills run inside it.

| # | Step | Who | What happens |
|---|---|---|---|
| 1 | Brief and references | Designer (in Lumora) | Artwork type, art style, brief (≤2,000 chars), optional text, ratio (Auto/Square/Wide/Portrait), main ref + ≤5 more (character / background / style / other), engine (Adobe or Craft). `rules.md` is snapshotted into the job. |
| 2 | Brief refiner + plan | Claude asks, designer answers and approves | Refiner (Sonnet, read-only) asks blocking or nice-to-know questions with suggested answers and assumptions, then writes a tagged brief (`[client]`, `[reference]`, `[answer]`, `[ASSUMED]`). The designer clicks "Use this brief". Claude drafts a design plan that the designer edits and approves. A changed brief makes the plan out of date. |
| 3 | Three thumbnails | Claude | A = direct answer, B = different composition, C = bolder colour/light. Read-only SVG runs, 1–3 min each, one SVG per asset + merged design. The server sanitises, merges and rasterises them. Up to 4 attempts per option; an option that keeps failing is dropped; if all fail, a human is asked. |
| 4 | **Pick one** | Designer | Picks one or asks for changes (new round of three). The pick is locked by sha256 in `approvals/concept.json`; a changed file blocks production. |
| 5 | Blueprint + native rebuild | Claude agent | Locked SVGs go to `production/blueprint/` with a scale factor. A blank native doc is opened and every asset redrawn from the coordinates: one named group per asset, no clipping masks, no compound paths, all paths live. **Never** place, open, embed, trace or paint over the preview files; no Generative Fill/Expand. |
| 6 | Pass 1: colour comp | Agent | Flat palette colours, main shadows, title, in one batch (stage `comp`). |
| 7 | **Gate 1: approve the look** | Designer | "Changes" redoes pass 1 only. |
| 8 | Pass 2: colour + render | Agent | Materials, form and cast shadows, highlights, needed effects, final grade (stage `color`). |
| 9 | **Gate 2: colour feedback** | Designer | Redoes pass 2 only. |
| 10 | Pass 3: sketch + line art | Agent | All parts in one pass, on top of the approved colour (stages `sketch`, `line_art`). |
| 11 | **Gate 3: line art feedback** | Designer | Redoes pass 3 only. |
| 12 | Final review + structure check | Server + reviewer | Read-only reviewer scores a 10-criterion rubric; <95/100 or any critical/major defect reopens stages. Real Illustrator `doc structure` check: no compound paths, no clipping masks, one named group per asset, no generic names. If the check can't run, a human is asked. |
| 13 | **Gate 4: final approval** | Designer | Approves the exact version (hash of the master files). |
| 14 | Export | Server | `exports/`: `artwork.psd`, `artwork.ai`, `artwork.eps`, `artwork.png`, `breakdown-1-sketch.png`, `breakdown-2-line-art.png`, `breakdown-3-color.png`, `final_report.json`. A missing breakdown blocks export. |

Every gate is bound to the sha256 of that pass's `preview.png`.

**Inside every pass:** each stage writes a checkpoint, captures and a report (`production/stages/<asset>/<stage>.json`).
An independent read-only verifier judges it, and failures get targeted correction runs. A stage is blocked and a human
asked when:
- the same defect appears twice;
- two corrections don't reduce the critical/major defects;
- there are more than 6 corrections (`LUMORA_MAX_STAGE_CORRECTIONS`).

An earlier failure invalidates later stages.

**Server states (the server, not the LLM, moves them):** `BRIEF_PENDING → ART_DIRECTION_READY → CONCEPT_GENERATING →
CONCEPT_QA → CONCEPT_REVIEW → CONCEPT_APPROVED → ASSET_PLANNING → PRODUCTION ⇄ STAGE_VERIFYING ⇄ STAGE_CORRECTING →
PASS_REVIEW → PASS_APPROVED → … → ASSEMBLY → FINAL_QA → FINAL_REVIEW → EXPORTING → DELIVERED`, plus
`HUMAN_INTERVENTION_REQUIRED` and `CANCELLED`. Transitions are logged in `status.json` and `logs/transitions.jsonl`.

**Production sandbox (`server/gate.ts`):**
- connectors rooted at `<job>/production`;
- `--strict-mcp-config`;
- no Bash, PowerShell or web tools;
- deny rules on the concept and approvals folders;
- a PreToolUse guard hook (`production-guard.mjs`);
- Final QA refuses any byte copy of the concept.

**Hand-made route:** a brief that forbids AI never enters the flow. It becomes `handmade-job-sheet.md` (from the
`hand-made` skill). A person draws it and uploads the PSD/AI (checked from its bytes: layered PSD, real .ai, ≤1 GB).

## 6. Lumora features beyond the core flow (all built and pushed)
- **Live studio:**
  - live window view every 1.5 s;
  - Pause, Stop, Resume (same Claude session via `--resume`);
  - "Tell the agent" notes sent into the running session;
  - "Ask when unsure" (≤3 questions per pass);
  - an end-goal card;
  - rewind to any checkpoint and redo one asset;
  - per-asset notes pinned on the preview at a gate.
- **Live dock:** Photoshop and Illustrator shown on the right of every page; one click jumps to the real app.
- **Agent screen:** watch the agent on a second monitor. **Hands-off auto-pause:** the agent pauses when the designer
  types or clicks in Photoshop or Illustrator. Background: `docs/two-monitor-plan.md`, which notes that one Photoshop
  instance freezes while a script runs.
- **Status lights:** green, amber or red per Adobe app, with Reconnect. A job pauses if an app closes mid-job.
  Photoshop's startup warning is detected (see the connector change in section 15).
- **Job settings:**
  - skill override, canvas, DPI, RGB/CMYK, locked palette, fonts, exact text, deliverables, redo cap;
  - an "Advanced" view of models per role.
- **Models (`production/models.json`):**
  - creator: Opus, high effort, 250 turns;
  - preview, verifier, final review and refiner: Sonnet, medium;
  - drafter: Sonnet, low.
  - Runs set `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`.
- **Usage ledger** in `production/usage.jsonl`. The **usage-limit pause** puts the queue on hold until the reset time.
- **Subscription-only lock (owner decision 2026-12-02):**
  - only this PC's `claude` login;
  - no backup accounts, no API key, no OpenAI, no fallback;
  - credentials are stripped from each run's environment.
- **Feedback → skill lessons:**
  - suggestions go to `production/feedback/feedback.jsonl`;
  - Claude drafts `LESSONS.md` lessons, shown as a before/after diff; **nothing is written until the owner approves**;
  - snapshots and rollback in `production/skill-history/`;
  - lessons that would weaken the master orchestration are refused.
- **Request change** on in-progress and delivered jobs.
- **Skills screen:**
  - default skill;
  - add a skill (from a file or pasted text; never overwrites);
  - per-style and per-artwork routing in `production/skills.json`;
  - brief checklists.
- **Design assets MCP:** licence-checked icons, fonts, textures and public-domain reference; credits go in
  `asset-credits.json`.
- **Security:**
  - binds to 127.0.0.1;
  - exact Host allowlist;
  - Origin header required on writes;
  - the server decides skills, canvas and file names;
  - only fixed file names are downloadable.

## 7. Adobe connector (`adobe-connector/`)
- `cli-anything-photoshop` / `cli-anything-illustrator`: Python CLIs (`--json`) **and** MCP servers that run JSX in
  the real apps through COM.
- Tools include `doc_new/open/save/export`, layers, `path_svg` (Bezier paths from SVG data), `path_draw`
  (`smooth`, `corner`), `shape`, `text_add`, `item_group`, `pathfinder`, and `doc structure` (used by the structure
  check).
- Version pin: no other Adobe version is ever launched, because a 2027 install asks for a licence key.
  - Photoshop: `Photoshop.Application.170`, major 24 (2023).
  - Illustrator: `Illustrator.Application.28`, major 28 (2024). **Uncommitted local change; docs still say 2022.**
- It only reads and writes inside `--allowed-root` folders. Lumora starts per-job connector instances rooted at the
  job's `production/`.
- The agent never gets Illustrator `trace`.

## 8. Studio rules (`studio-frontend/production/rules.md`)
Every agent reads them: the preview maker, the drawing agent and both reviewers.
- **Make:** hand-made-looking 2D art in the named style, with deliberate line weight, slightly varied shapes and a
  chosen palette.
- **Never include:**
  - a glossy generic "AI mascot" look;
  - lens flare, bokeh or sparkles unless asked;
  - broken anatomy or extra fingers;
  - unrequested text, watermarks or gibberish lettering;
  - muddy, low-contrast colour.
- **Source files:**
  - every asset in its own named group;
  - no clipping masks, no compound paths, no rasterised art in vector files;
  - no "Layer 1" or "Path 37" names.
- **Errors to avoid:**
  - gaps where shapes should meet, stray points, visible stroke overlaps;
  - wrong spelling or size;
  - anything that does not match the approved preview.

## 9. Skills inventory and routing
- **In the repo (`skill/`):**
  - `universal-artwork-production-agent` (master);
  - `2d-artwork-photoshop-illustrator` (default skill);
  - `2d-pfp`, `vtuber-master`, `2d-vector-salik` (house-style recipe), `2dvector-photoshop-illustrator-salik`;
  - `hand-made` (a checklist for people, never an agent drawing skill).
- **Only on the old PC (`~/.claude/skills/`):** the `artstyle-*` skills listed in section 4, plus
  `universal-chibi-artwork-skill`, `universal-anime-artwork-skill`, `universal-2d-vector-art-studio`,
  `layered-character-psd`, `live2d-rig-master`, `adobe-custom-artwork`, `cli-anything-photoshop`,
  `cli-anything-illustrator`, the `quixotix-*` engineering skills and the motion-graphics skills.
- **Routing (`production/skills.json`):**
  - default `2d-artwork-photoshop-illustrator`;
  - styles: anime-cel and manga → `artstyle-anime-manga`, pastel-anime → `artstyle-semi-real-pastel-anime`,
    semi-real → `artstyle-semi-realistic`, chibi → `artstyle-chibi-sd`, cartoon and flat-vector →
    `artstyle-cartoon-vector`, pixel-art → `artstyle-pixel-art`, digital-painting →
    `artstyle-digital-painting-concept`, viking → `artstyle-viking-medieval`, vtuber-model → `vtuber-master`,
    pfp-cinematic → `2d-pfp`; the rest use the default;
  - artworks: profile-art and gaming-avatar → `2d-pfp`; the rest use the default.
- A job loads the master orchestration first, then the style skill, then the artwork skill. A missing skill refuses
  the job.

## 10. Knowledge graph (entities → relations)
```mermaid
graph LR
  Owner[Owner / designer] -->|writes brief in| Lumora
  Boss -->|set flow 2026-11-30| Flow[Master orchestration §0]
  Lumora -->|enforces| Flow
  Flow -->|reads| Rules[rules.md]
  Flow -->|loads first, then| StyleSkill[Style skill via skills.json]
  Lumora -->|spawns| Refiner & Planner & Preview & Creator & Verifier & FinalReview
  Preview -->|3 SVG thumbnails| Pick{Designer pick}
  Pick -->|sha256 lock| Blueprint[production/blueprint]
  Creator -->|draws natively via| Connector[adobe-connector MCP]
  Creator -.->|or| Craft[PhotoCraft + VectorCraft MCP]
  Connector --> PS[Photoshop 2023] & AI[Illustrator 2024]
  Creator --> P1[Pass 1 comp] --> G1{Gate 1} --> P2[Pass 2 colour] --> G2{Gate 2} --> P3[Pass 3 sketch+line] --> G3{Gate 3}
  Verifier -->|checks every stage| Creator
  G3 --> Structure[Structure check in real Illustrator] --> FinalReview --> G4{Gate 4} --> Export[PSD AI EPS PNG + breakdown]
  Owner -->|approves| Pick & G1 & G2 & G3 & G4
  Feedback[Designer feedback] -->|owner-approved lessons| StyleSkill
  NoAIBrief[No-AI brief] -->|routes to| HandMade[hand-made job sheet]
```
Key facts as triples:
- Lumora `is` the studio app; `lives in` `studio-frontend/`; `pushed to` designer-software.
- Master orchestration `is defined in` `skill/universal-artwork-production-agent/SKILL.md §0`; `wins over` style skills.
- Thumbnail `is made by` Claude (read-only SVG); `is never placed in` production files; `geometry may be` re-drawn natively.
- Gate N `is bound to` the sha256 of pass N's preview; `"changes" reopens` only pass N.
- Agent runs `use` this PC's Claude subscription only; `never use` API keys or a fallback account.
- Delivered files: `artwork.psd/.ai/.eps/.png` + 3 breakdown PNGs, `from` `exports/` only, `after` Gate 4.

## 11. Decisions log (dated)
- **2026-11-23:**
  - Lumora moved into its own repo, `designer-software`.
  - Standing rule: push the app after every change.
- **2026-11-25:** the master orchestration becomes mandatory for every design job. Cause: a thumbnail was made by
  compositing OpenAI layers, which broke the spec.
- **2026-11-26:**
  - The designer rejected a glossy AI-looking mascot. Concepts must look hand-made (see `rules.md` and
    `concepts-must-look-human-made`).
  - try-2 experiments: craft-parallel.
- **2026-11-30 (boss):** the new flow, with three Claude SVG thumbnails, colour **before** sketch and line art, three
  gated passes, a structure check, Gate 4 and EPS delivery. Re-drawing the approved vector geometry natively is
  allowed, stated openly.
- **2026-12-01:** the studio's Illustrator switched from 2022 to 2024 (local connector change, not yet committed).
- **2026-12-02 (owner):**
  - Subscription-only: removed the API-key fallback, the OpenAI concept engine and backup accounts. Localhost
    hardening. Personal single-PC tool.
  - Built: slices for limits, ledger, models, feedback lessons, request change and launcher.
- **2026-12-02 → 12-03:**
  - Brief refiner.
  - Slices A, B and C: status lights and Reconnect; job settings, redo cap and pinned notes; the live studio.
  - Two-monitor plan, agent screen, hands-off auto-pause, live dock. The last commit is `b7f13b6`.
- **2026-12-03:**
  - In discussion mode, the full flow was walked through with the user.
  - Eleven open questions were raised (section 14).

## 12. Shared materials
- `docs/workflow-review.html`: the boss review page with selectable options for the boss's point of view. A
  published Claude artifact of it exists in the old account (probably titled "AI-Integrated Design Workflow –
  Quixotic Creatives"). **Artifacts don't transfer between accounts:** republish from the HTML file if needed.

## 13. Standing rules for Claude (from the user's CLAUDE.md files and memory)
1. **Every artwork/design request:** load and follow `skill/universal-artwork-production-agent/SKILL.md` first, with
   no shortcuts. Briefs that forbid AI go to `skill/hand-made`.
2. **Never** place, open, embed, paste, trace or paint over preview or concept files or any generated pixels. No
   Generative Fill/Expand in production. Image generation is "Claude only (free)", with no paid image API.
3. Concepts and art must **look human-made**: brush-ink line with pressure, a few big deliberate shapes, slight
   asymmetry, hand-lettered type, a limited flat palette. No glossy template look.
4. **Report honestly:** blocked stages, unsupported Adobe operations and quality limits are stated, never faked. Never
   claim tests, runs or numbers that weren't actually executed. Status labels: VERIFIED / BLOCKED / NOT VERIFIED.
5. Code work follows the `quixotix-quality-engineering` skill: vertical slices, RED→GREEN→REFACTOR, unit +
   integration + E2E evidence.
6. **Lumora app (`studio-frontend`):** after every change, run the tests, then commit and **push to
   `designer-software` main without asking**.
   - Use the identity from `git log -1` per command (`git -c user.name=… -c user.email=…`), don't change git config.
   - No AI co-author trailer.
   - Never commit `production/jobs/`, `.env*`, `node_modules`, `dist` or `test-results`.
7. **Parent skill repo:** commit and push only when the user says so.
8. Git: don't add Claude or Anthropic as authors and don't append Co-Authored-By trailers; preserve the user's identity.
9. Browser: use the **Obscura** headless MCP first for public pages; use the built-in browser for localhost (Lumora on
   127.0.0.1:5173).
10. When the user says "discussion mode", don't edit, run, commit or publish. Just talk.
11. Explain in plain words, with diagrams where they help; the user likes a flow drawn in the chat.

## 14. Open questions waiting for the user or boss
1. **Client approval:** does the client see thumbnails or the colour comp, or only the final? Where does client
   feedback enter?
2. **Exact sizes:** Lumora offers only Auto/Square/Wide/Portrait at brief time. Should there be per-type pixel presets
   (YouTube thumbnail 1280×720, Twitch emotes 112/56/28, etc.)? Job settings already allow canvas, DPI and CMYK after
   sending.
3. **Client brand kit:** add a field for fonts, palette and logo to the brief?
4. **Revision cap:** how many "changes" rounds per gate before escalating? (A per-job redo cap exists in Job settings;
   the studio default is undecided.)
5. **Approvers:** one designer, or does the boss sign Gate 4 or the thumbnail pick?
6. **Line art last:** keep colour → line art? Label the client breakdown as a "layer breakdown", not "our process",
   since production order differs.
7. **Photoshop ↔ Illustrator handoff:** which app owns each pass, and when does the file move between them?
8. **Compound paths:** allow named ones for real holes (O, A, rings)? Today a hole is drawn as a separate shape on top.
9. **Rules scope:** keep one studio `rules.md`, or add per-client or per-artwork-type rules?
10. **After delivery:** reopen the job at a gate (Request change does this today) or start a new job?
11. **Stale text in the master skill:** §1, §3, §6 and §8 still describe the OpenAI concept and seven stages. §0
    overrides them, but agents read them too. Proposal: rewrite to match §0.

## 15. Current state and next steps (as of 2026-12-04)
**Uncommitted in the parent repo:**
- `adobe-connector/*`:
  - Illustrator pinned to **2024 (v28)** instead of 2022.
  - New `_app_dialogs()` in `jsx_backend.py`: when COM fails, it reads the app's visible startup dialog and tells the
    designer to close it.
  - Tests in `tests/test_shared.py` and `test_core.py`.
- `studio-frontend` submodule pointer: the parent records `09488fa`, the app is at `b7f13b6`.
- Untracked: `docs/`, `projects/try-2/`, and this file.

**Inconsistency to fix:** README.md, `install.ps1` and `studio-frontend/README.md` still say Illustrator 2022. Update
them to 2024 when the connector change is committed, and re-run `pytest` in `adobe-connector`.

**Not verified (from the app README):**
- live Claude creator and verifier runs under the orchestration;
- the deny rules and guard hook inside a real Claude Code run;
- real drawing quality through all three passes in Adobe or Craft.

Only the connectors' refusal of the concept path was run against the real apps. The tests use the demo runner.

**Suggested next steps, in order:**
1. Get the user's answers to section 14, questions 1, 4 and 5: who approves what, and how many rounds.
2. Commit the connector change plus the doc updates to 2024 and bump the submodule pointer, after the user OKs a
   parent-repo commit.
3. Rewrite the stale sections of the master skill to match §0 (question 11).
4. Move the `artstyle-*` skills into `skill/` so a fresh install has them.
5. Run one real end-to-end job in Lumora with real Adobe apps, and record honestly what passed and failed.

## 16. Memory files to recreate in the new account
Save each under `~/.claude/projects/<project>/memory/` (one fact per file) and index it in `MEMORY.md`:
- `design-master-orchestration`: rules 1–2 and the flow in section 5.
- `concepts-must-look-human-made`: rule 3.
- `push-designer-software-every-time`: rule 6.
- `designer-software-repo-layout`: section 3.
- `project-context-handoff`: "Read `PROJECT-CONTEXT.md` at the repo root first; it is the single handoff file."
