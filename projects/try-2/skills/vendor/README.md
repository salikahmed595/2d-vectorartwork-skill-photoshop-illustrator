# Vendored open-source design skills

These are unchanged copies of the licensed **text** of open-source agent skills. Each is pinned to an exact upstream
commit and listed in that folder's `SOURCE.md`. How studio agents use them, and what they must ignore, is in
`../craft-parallel-artwork/SKILL.md`. Our production rules always win over anything written here.

Only Markdown and licence files were copied. No scripts, fonts, images or logo libraries were copied.

| Folder | Upstream | Licence | Notes |
|---|---|---|---|
| `logo-design` | kaankiziltug/logo-design-skill | MIT | The trademarked logo library and the scripts were left out (`UPSTREAM-TRADEMARKS.md`). |
| `pixel-art-studio` | Gamezxz/pixel-art-studio | MIT | `cleanup.md` (the image-model route) was left out. Never use the "Hybrid pipeline" section of its SKILL.md. |
| `color-expert` | meodai/skill.color-expert | CC-BY-4.0 | **Attribution:** "Color Expert skill by meodai (David Aerne), CC BY 4.0". Only SKILL.md was copied, because some reference files are third-party (see its notices file). |
| `canvas-design` | anthropics/skills | Apache-2.0 | Its own `LICENSE.txt` is kept. The fonts were left out. |
| `algorithmic-art` | anthropics/skills | Apache-2.0 | Its own `LICENSE.txt` is kept. The p5.js templates were left out. |
| `theme-factory` | anthropics/skills | Apache-2.0 | Its own `LICENSE.txt` is kept. The showcase PDF was left out. |
| `ink` | simota/agent-skills | MIT | |
| `typography-expert` | curiositech/some_claude_skills | MIT (repository) | |
| `icon-design`, `typography`, `color-palette`, `layout-composition` | ArnavPuri/designskills | MIT | The web and CSS parts don't apply. |

Exact commits and retrieval dates are in each folder's `SOURCE.md`.

**Security check (2026-11-26).** All files were scanned for prompt-injection phrases, shell download commands, secrets and
AI image-generation instructions. No injection phrases or credential requests were found. The only AI-generation content was the
pixel-art-studio hybrid route, which is handled as described above.

**Rejected during research.** These were not vendored, for the reasons given:
- skills with no licence or a copyleft (AGPL) licence
- skills built on AI image generation (sprite, thumbnail, overlay, avatar and SVG generators)
- skills that trace generated or source pixels into vectors
- Anthropic's own brand-guidelines skill
