# Project rules

## Every design job follows the master orchestration (user, 2026-11-25)
For ANY artwork or design request (thumbnails, posters, PFPs, characters, logos, emotes, banners, overlays,
VTuber art, backgrounds), load and follow `skill/universal-artwork-production-agent/SKILL.md` first, with no
shortcuts. It is the main orchestration of this product. Style skills in `skill/` run inside it, and it wins
any conflict.

In short:
- Brief and style contract, then an OpenAI concept (reference only), then concept QA, then **designer approval**.
- After approval: a blank native Photoshop/Illustrator document, an asset registry, and the seven stages for
  every asset (Sketch, Line Art, Color Fill, Texture, Shadows & Highlights, Effects, Color Grading), each with
  independent verification and targeted correction. Then assembly, final QA, **designer final approval**, export.
- Never place, embed, paste, trace, sample or paint over the concept or any generated pixels in production. No
  Generative Fill/Expand in production.
- A brief that forbids all AI goes to `skill/hand-made` (human-only route).
- Report honestly: blocked stages, unsupported Adobe operations and quality limits are stated, never faked.
