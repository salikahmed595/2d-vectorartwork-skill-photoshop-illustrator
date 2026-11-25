# Pencil-tool sketch protocol (Stage 1, Illustrator)

How the agent draws a Stage-1 sketch with Illustrator's real Pencil tool. Each line is a mouse drag the
agent sends itself, never a placed, traced or generated image. Engine: `scripts/pencil_engine.py`.
Tests: `cd scripts && python -m unittest test_pencil_engine`. The live trial was the RE Requiem hero head on
2026-11-25 (`D:\Salik\thumbnails\re-requiem-native\production\pencil_v2\`).

## 1. Why the first agent sketches looked like a beginner's
Diagnosed on the v1 sketch ("like a 5th-class student"):
| Amateur tell | Cause | Engine fix |
|---|---|---|
| Wobbly, faceted curves | 30 px mouse steps with jitter at 41 % zoom | Zoom ladder plus Douglas-Peucker sampling (0.6 px tolerance, segments of 14 px or less) |
| Everything the same dark line | One pass, one weight | Six passes, each with its own colour, weight, opacity and brush |
| Lines landing in the wrong place | The view moved between strokes; no check | View lock per batch, then geometry readback and drift deletion |
| Contours drawn as closed loops | Shapes traced like stencils | Lint rejects long closed loops; `artist_split()` makes overlapping arcs |
| No light or form | No value structure | Hatch pass with jittered, form-following lines |

## 2. Research basis
- **Professional sequence:** gesture, then construction, then a clean-up or refine pass, then line art.
  Structure comes first and detail last. Line weight carries hierarchy: heavier on the silhouette, at
  overlaps and on the shadow side, lighter for construction.
  Sources: Smashing Magazine, *The Process Behind Good Illustration, Part 2*
  (https://www.smashingmagazine.com/2010/06/the-process-behind-good-illustration-part-2/); Sketchbook
  Artists, line weight for depth
  (https://sketchbookartists.odoo.com/blog/tuesday-how-tos-3/refining-line-weight-for-depth-emphasis-49);
  Vizcom, sketching techniques (https://vizcom.com/blog/sketching-techniques-for-designers).
- **Agents that sketch** do best when they plan part by part and draw short, concise, ordered strokes
  rather than one long scribble. Sources: SketchAgent (https://arxiv.org/abs/2411.17673);
  https://arxiv.org/pdf/2411.16446.pdf; Sketching Agent (https://chenyinlin2.github.io/Sketching_Agent/).
- **Illustrator Pencil:** Fidelity runs from Accurate to Smooth. Smooth over-simplifies short agent strokes,
  so use Accurate, with Fill / Keep selected / Close paths / Edit selected paths all off. Source: Adobe,
  Pencil tool options
  (https://helpx.adobe.com/illustrator/desktop/draw-shapes-and-paths/draw-shapes/pencil-tool-options.html).
- **View scripting** (`views[0].zoom`, `centerPoint`, `bounds`):
  https://illustrator-scripting-guide.readthedocs.io/jsobjref/View.html

## 3. Pass hierarchy (`PASSES` in the engine)
| Pass | Purpose | Look | Screen tolerance | Max zoom |
|---|---|---|---|---|
| gesture | Movement and rhythm | Blue #7fa7d9, 1.5 pt, 40 % | 7 px | 0.9 |
| construct | Volumes and centre/feature lines | Blue, 1.5 pt, 35 % | 6 px | 1.4 |
| block | Big planes and silhouette blocks | Grey, Pencil-Thin brush, 55 % | 5 px | 1.4 |
| refine | Committed contours | Graphite, "Pencil" brush, 92 % | 3 px | 2.0 |
| accent | Shadow-side, overlap and silhouette weight | Near-black, Pencil-Thick, 100 % | 3 px | 2.0 |
| hatch | Value on the shadow side, following the form | Graphite, Pencil-Thin, 0.6 pt, 45 % | 4 px | 1.4 |

"Pencil - Feather" was tried for hatching and rejected: on short strokes it makes blotchy dashes with dots
at the ends.

## 4. Plan rules (run `pencil_engine.py lint PLAN.json` until it prints `clean`)
- Construction plus gesture ink stays at or below 45 % of the total.
- A refine pass, an accent pass and a hatch pass must all exist.
- No long closed loops in refine or accent. Split long strokes with `artist_split()`.
- Stroke ids are unique.
- Plan in canvas px, part by part, using one light direction. Use `hatch(poly, angle, spacing, jitter=0.6..1)`
  for value. Its lines are never shorter than `MIN_HATCH` (12 canvas px).
- **The plan is the drawing.** The engine guarantees the plan is drawn accurately; it does not make a weak
  plan good. Before drawing anything, render the plan preview (Pillow, bookkeeping only) and send it to an
  independent verifier with section 9's checklist. Fix the plan first: redoing a drawn batch costs far more
  than editing the plan.

## 5. Setup, once per UI layout
1. Bring Illustrator to the front (computer-use, full tier) and select the Pencil tool. Set Pencil options
   as in section 2 (double-click the tool).
2. Note the safe drawing area in screenshot-frame px, away from the toolbar, panels and any recording
   widget. The default is `(80,45,1220,785)`.
3. `build PLAN --out DIR`, then `calibrate DIR` (draw the 3 ticks it prints), then `calibrate DIR --fit`.
   This fits `wx0/wy0` by ICP over whole curves, which is robust to the Pencil trimming stroke ends.

## 6. Per-batch loop
```
python pencil_engine.py step  DIR N     # locks zoom and centre, prints <=180 computer_batch actions
<paste the printed actions verbatim into computer_batch>
python pencil_engine.py check DIR N     # geometry match, verify, prune, damped calibration nudge
python pencil_engine.py requeue DIR     # only if check reported drifted or missing strokes
```
After all batches, run `style DIR` (brushes plus each pass's opacity and width; safe to re-run when
re-tuning). Then export a PNG and hand it to an independent verifier subagent that is given the image and
the stage criteria, not your own opinion. Log the result in `logs/verification.jsonl` and save the `.ai`.

## 7. How `check` decides
- It reads every unverified path on the pass layer and **matches it to the plan by geometry**:
  `match_paths`, greedy on deviation and gated at 25 % of stroke length + 20 px. It never matches by draw
  order.
- It keeps a path when its mean symmetric deviation is at most `tol_px/(zoom*f) + 1.5` canvas px. Kept
  paths are named `pz:<pass>:<id>`.
- It deletes drifted paths and unplanned "stray" paths. Drifted and missing strokes are requeued, up to
  `MAX_ATTEMPTS = 3`; after that they are reported as failed.
- It nudges calibration only from **passing** strokes of an **intact** batch: all paths present, no strays,
  at most a quarter drifted. The nudge is damped to 0.7 and capped at `MAX_NUDGE = 6` screen px.
- `step` skips strokes under `MIN_STROKE_PX = 14` screen px and reports them, because the Pencil silently
  drops such short drags.

## 8. Failure modes seen live, and recovery
| Symptom | Real cause | Recovery |
|---|---|---|
| Mouse stuck down, stray long line, view shifted | Another window (a shell overlay, Chrome, Settings) stole focus mid-batch | `left_mouse_up`, screenshot, re-front Illustrator, let `check` prune, re-run `step` |
| Deviation growing along the batch (12 → 160 px) on strokes that look right | Before 2026-11-25, tiny strokes made no path and naming by order shifted every label | Fixed by `match_paths` and `MIN_STROKE_PX`. If an old run shows this, restore `calib` from the last good batch's `calib_used` |
| Calibration jumps by tens of px | A nudge was fitted on mislabelled or focus-loss data | Fixed by the guarded `calib_nudge`. Restore from `calib_used` and re-run `step` |
| `Cannot assign value (script line 16)` | A negative number was injected as `a--b` | Fixed: every injected number is parenthesised (unit-tested) |
| COM error "Object is not connected to server" | The Illustrator bridge dropped a call | `run_jsx` retries 3 times. Otherwise wait and re-run |

## 9. Live results and the quality bar (RE Requiem hero head, 2026-11-25)
- 133 planned strokes. 130 drawn and verified (most deviations 0.4–2.8 px). 3 hatch flecks were skipped as
  too short to draw.
- 21 batches. Two faults were caught by the loop: a focus loss, and the mislabelling bug that is now fixed.
- **Cost:** each batch's action list (up to ~8 KB of JSON) passes through the agent's context twice (printed,
  then pasted). Budget about 21 tool round-trips of that size for a head, and about 5–8× more for a full
  thumbnail.
- **Independent verifier verdict: FAIL as a production-grade Stage-1 sketch.**

  | Criterion | Score |
  |---|---|
  | Construction | 3/5 |
  | Proportions and anatomy | 2/5 |
  | Line quality | 2/5 |
  | Value | 3/5 |
  | Hair | 2/5 |
  | Ready for line art | 2/5 |

  Better than the amateur v1 on construction and light logic. These problems are all **in the plan**, not
  in the drawing engine:
  - the far-face silhouette is a straight line (no brow notch, eye-socket dip, cheekbone or chin);
  - the lower third is too short;
  - the hair is scratches inside a helmet outline;
  - the neck and collar don't connect (no sternocleidomastoid, trapezius or collarbones);
  - the under-jaw hatching is muddy, with no designed cast-shadow edge;
  - the centre line doesn't wrap the form.
- **Plan checklist** (apply before drawing, from the verifier's corrections):
  1. The silhouette contour carries every landmark: brow, socket, cheekbone, cheek taper, chin.
  2. The face thirds are equal.
  3. Hair is 5–7 designed clumps with tapered tips, volume above the skull and a readable hairline.
  4. Neck: the sternocleidomastoid runs from behind the ear to the pit of the neck, with the trapezius slope
     and collarbones, so the clothing attaches.
  5. Cast shadows are one designed shape, not cross-hatch mud.
  6. Construction lines wrap the form (curved centre line).
  7. The hero size suits the thumbnail.

## 10. Honesty rules
- These strokes are drawn by an AI agent driving the real Pencil tool. Disclose this as AI-assisted native
  drawing, never as hand-drawn or AI-free.
- No generated, placed, traced or sampled pixels go into the document. The approved concept is viewed
  only in a separate viewer.
- The graphite look comes from Adobe's bundled art brushes (`Artistic_ChalkCharcoalPencil.ai`), applied
  to the Pencil paths. Geometry stays the Pencil's. Say so when reporting.
- Report skipped, failed and requeued strokes, calibration repairs and verifier verdicts exactly as they
  were printed.
