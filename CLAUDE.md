# Project rules

Start of any session (new account or machine): read `PROJECT-CONTEXT.md` first. It is the one-file handoff of the
whole project (layout, flow, decisions, open questions, next steps).

## Every design job follows the master orchestration (user, 2026-11-25)
For ANY artwork or design request (thumbnails, posters, PFPs, characters, logos, emotes, banners, overlays,
VTuber art, backgrounds), load and follow `skill/universal-artwork-production-agent/SKILL.md` first, with no
shortcuts. It is the main orchestration of this product. Style skills in `skill/` run inside it, and it wins
any conflict.

In short (studio flow diagram of 2026-11-30, see §0 of the skill):
- Brief plus references (character, background, style, other) and the studio rules in `studio-frontend/production/rules.md`.
- **Three thumbnails** made by Claude (read-only SVG, one per asset plus the merged design, 1–3 min each); **the designer picks one**.
- On one native Illustrator/Photoshop file rebuilt from the locked geometry (`production/blueprint/`), one named group per asset,
  no clipping masks, no compound paths, three passes, each verified and then gated by the designer:
  colour comp in one batch → **Gate 1** (approve the look) → colour, shading, effects, grade → **Gate 2** →
  sketch and line art, all parts in one pass → **Gate 3**.
- Structure check of artwork.ai (groups, no compound paths, no clipping masks) → **Gate 4: final approval** → export
  PSD + AI + EPS + PNG and the client breakdown (sketch → line art → colour).
- Rule change (stated openly): re-drawing the approved vector geometry natively is allowed. Never place, open, embed, paste,
  trace or paint over the preview/concept files or any generated pixels. No Generative Fill/Expand in production.
- A brief that forbids all AI goes to `skill/hand-made` (human-only route).
- Report honestly: blocked stages, unsupported Adobe operations and quality limits are stated, never faked.
