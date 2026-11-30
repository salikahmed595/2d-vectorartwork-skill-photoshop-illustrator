# Project rules

## Every design job follows the master orchestration (user, 2026-11-25)
For ANY artwork or design request (thumbnails, posters, PFPs, characters, logos, emotes, banners, overlays,
VTuber art, backgrounds), load and follow `skill/universal-artwork-production-agent/SKILL.md` first, with no
shortcuts. It is the main orchestration of this product. Style skills in `skill/` run inside it, and it wins
any conflict.

In short (studio flow of 2026-11-30, see §0 of the skill):
- Brief plus references (character, background, style, other) and the studio rules in `studio-frontend/production/rules.md`.
- A static vector preview made by Claude (read-only, SVG per asset, merged), then **team approval** of that exact version.
- After approval: a blank native Photoshop/Illustrator document rebuilt from the locked preview geometry (`production/blueprint/`):
  one named group per asset, no clipping masks, no compound paths. Three stages per asset (Sketch, Line Art, Color), each
  independently verified and corrected. Then final QA, **designer final approval**, export of PSD + AI + EPS and the client
  breakdown (sketch → line art → colour).
- Rule change (stated openly): re-drawing the approved vector geometry natively is allowed. Never place, open, embed, paste,
  trace or paint over the preview/concept files or any generated pixels. No Generative Fill/Expand in production.
- A brief that forbids all AI goes to `skill/hand-made` (human-only route).
- Report honestly: blocked stages, unsupported Adobe operations and quality limits are stated, never faked.
