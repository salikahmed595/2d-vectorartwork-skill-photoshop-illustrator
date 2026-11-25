"""Unit tests for pencil_engine (pure geometry/planning; no Illustrator needed).

    cd skill/universal-artwork-production-agent/scripts && python -m unittest test_pencil_engine -v
"""
import math
import unittest

import pencil_engine as pe


class Geometry(unittest.TestCase):
    def test_screen_canvas_round_trip(self):
        c, v = pe.Calib(5, 30, 0.75), pe.View(-20, 79, 0.58)
        for p in [(0, 0), (2560, 1440), (1234.5, 678.9)]:
            q = pe.to_canvas(pe.to_screen(p, v, c), v, c)
            self.assertAlmostEqual(q[0], p[0], places=6)
            self.assertAlmostEqual(q[1], p[1], places=6)

    def test_screen_mapping_matches_measured_fit_view(self):
        # measured in this session: zoom 0.58, bounds L=-20 T=79.14 -> artboard corner near frame (10, 57)
        x, y = pe.to_screen((0, 0), pe.View(-20, 79.14, 0.58), pe.Calib())
        self.assertAlmostEqual(x, 9.8, delta=1.5)
        self.assertAlmostEqual(y, 56.8, delta=1.5)

    def test_simplify_keeps_endpoints_and_drops_collinear(self):
        line = [(i, 2 * i) for i in range(50)]
        s = pe.simplify(line, 0.5)
        self.assertEqual(s, [line[0], line[-1]])

    def test_simplify_keeps_corner(self):
        s = pe.simplify([(0, 0), (5, 0), (10, 0), (10, 5), (10, 10)], 0.5)
        self.assertIn((10, 0), s)

    def test_densify_caps_segment(self):
        d = pe.densify([(0, 0), (100, 0)], 14)
        self.assertTrue(all(math.hypot(b[0] - a[0], b[1] - a[1]) <= 14 + 1e-9 for a, b in zip(d, d[1:])))
        self.assertEqual(d[-1], (100, 0))

    def test_catmull_passes_through_controls(self):
        pts = [(0, 0), (50, 40), (100, 0), (150, 40)]
        out = pe.catmull(pts, per=5)
        for p in pts:
            self.assertLess(min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in out), 1e-6)


class ArtistHelpers(unittest.TestCase):
    def test_artist_split_covers_and_overlaps(self):
        arc = [(math.cos(t / 50) * 500, math.sin(t / 50) * 500) for t in range(0, 158)]
        parts = pe.artist_split(arc, 300)
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(pe.length(p) <= 300 * 1.2 for p in parts))
        self.assertLess(math.dist(parts[0][0], arc[0]), 1e-6)
        self.assertLess(math.dist(parts[-1][-1], arc[-1]), 15)
        # consecutive parts overlap (next starts before previous ends)
        self.assertLess(pe.poly_dist(parts[1][0], parts[0]), 1.0)

    def test_overshoot_extends(self):
        o = pe.overshoot([(0, 0), (10, 0)], 5)
        self.assertEqual(o[0], (-5, 0))
        self.assertEqual(o[-1], (15, 0))

    def test_hatch_inside_polygon(self):
        poly = [(0, 0), (200, 0), (200, 120), (0, 120)]
        for jitter in (0.0, 1.0):
            lines = pe.hatch(poly, 30, 12, jitter=jitter)
            self.assertGreater(len(lines), 8)
            for ln in lines:
                for p in (ln[0], ln[-1]):
                    self.assertTrue(-1 <= p[0] <= 201 and -1 <= p[1] <= 121, (jitter, p))

    def test_hatch_never_emits_lines_too_short_to_draw(self):
        tri = [(0, 0), (120, 0), (0, 90)]                    # narrow corner -> tiny spans near the tip
        for jitter in (0.0, 1.0):
            lines = pe.hatch(tri, 30, 8, jitter=jitter)
            self.assertTrue(lines)
            self.assertTrue(all(pe.length(ln) >= 12 - 1e-6 for ln in lines), jitter)

    def test_step_rejects_strokes_too_short_for_the_pencil(self):
        self.assertFalse(pe.drawable([(10, 10), (17, 12)]))       # 7 px drag: Illustrator drops it
        self.assertTrue(pe.drawable([(10, 10), (40, 12)]))

    def test_hatch_jitter_varies_but_is_deterministic(self):
        poly = [(0, 0), (300, 0), (300, 200), (0, 200)]
        a = pe.hatch(poly, 60, 10, jitter=1.0, seed=3)
        self.assertEqual(a, pe.hatch(poly, 60, 10, jitter=1.0, seed=3))
        lens = [pe.length(ln) for ln in a]
        self.assertGreater(max(lens) - min(lens), 20)          # not ruled: lengths vary
        angles = {round(math.degrees(math.atan2(ln[-1][1] - ln[0][1], ln[-1][0] - ln[0][0]))) for ln in a}
        self.assertGreater(len(angles), 2)                      # angle wanders


class Planning(unittest.TestCase):
    def setUp(self):
        self.c, self.safe = pe.Calib(), pe.DEFAULT_SAFE

    def test_small_detail_gets_high_zoom_big_gesture_low(self):
        eye = {"id": "eye", "pass": "refine", "pts": [(1800, 400), (1840, 395), (1870, 405)]}
        sky = {"id": "sky", "pass": "gesture", "pts": [(0, 700), (2560, 700)]}
        self.assertEqual(pe.pick_zoom(eye, self.safe, self.c), 2.0)
        self.assertEqual(pe.pick_zoom(sky, self.safe, self.c), 0.58)

    def test_tiles_fit_safe_area_and_follow_pass_order(self):
        strokes = [{"id": f"h{i}", "pass": "hatch", "pts": [(100 + i * 90, 300), (140 + i * 90, 360)]} for i in range(25)]
        strokes += [{"id": "c", "pass": "construct", "pts": [(10, 10), (2500, 1400)]}]
        tiles = pe.plan_tiles(strokes, self.safe, self.c)
        self.assertEqual(tiles[0]["pass"], "construct")
        for t in tiles:
            s = t["zoom"] * self.c.f
            self.assertLessEqual((t["bb"][2] - t["bb"][0]) * s, self.safe[2] - self.safe[0])
            self.assertLessEqual((t["bb"][3] - t["bb"][1]) * s, self.safe[3] - self.safe[1])

    def test_stroke_actions_shape_and_safety(self):
        v = pe.View(1500, -200, 1.4)   # a zoomed view
        pts = pe.catmull([(1600, 300), (1650, 280), (1700, 300), (1720, 350)], per=8)
        acts, pix = pe.stroke_actions(pts, v, self.c)
        self.assertEqual(acts[1]["action"], "left_mouse_down")
        self.assertEqual(acts[-1]["action"], "left_mouse_up")
        self.assertTrue(all("coordinate" in a for a in acts if a["action"] == "mouse_move"))
        self.assertTrue(all(math.hypot(b[0] - a[0], b[1] - a[1]) <= pe.MAX_SEG + 0.8 for a, b in zip(pix, pix[1:])))
        # the planned curve stays within the sampling tolerance (+ integer rounding) of the mouse path
        s = v.zoom * self.c.f
        scr = [pe.to_screen(p, v, self.c) for p in pe.densify(pts, 1.0 / s)]
        self.assertLess(max(pe.poly_dist(p, pix) for p in scr), 0.6 + 0.75)

    def test_stroke_ends_with_sacrificial_stub(self):
        # live: Illustrator's Pencil drops the LAST mouse event before mouse-up, cutting off the whole final
        # segment (up to 58 px with long segments). The true end point must not be the last event.
        v = pe.View(1500, -200, 1.4)
        pts = [(1600, 300), (1700, 300)]
        acts, pix = pe.stroke_actions(pts, v, self.c)
        end = pe.to_screen(pts[-1], v, self.c)
        self.assertLess(math.dist(pix[-2], end), 0.8)            # real end is reached by a kept event
        self.assertLessEqual(math.dist(pix[-1], pix[-2]), 3)     # the dropped one is a tiny stub
        self.assertGreater(pix[-1][0], pix[-2][0])               # continuing the stroke direction

    def test_end_gaps_detect_truncated_tail(self):
        planned = [(0, 0), (100, 0), (200, 0)]
        self.assertLess(max(pe.end_gaps(planned, planned)), 1e-6)
        g0, g1 = pe.end_gaps(planned, [(1, 0), (100, 0), (150, 0)])
        self.assertLess(g0, 2)
        self.assertAlmostEqual(g1, 50, delta=1)

    def test_fast_sampling_halves_actions_within_pass_tolerance(self):
        # speed: every mouse_move is JSON the agent must re-type into computer_batch
        v = pe.View(1500, -200, 1.4)
        pts = pe.catmull([(1550, 300), (1650, 240), (1760, 300), (1800, 420), (1750, 520)], per=12)
        old, _ = pe.stroke_actions(pts, v, self.c, tol=0.6, max_seg=14)
        for pname in pe.PASSES:
            new, pix = pe.stroke_actions(pts, v, self.c, tol=pe.sample_tol(pname))
            scr = [pe.to_screen(p, v, self.c) for p in pe.densify(pts, 1.0 / (v.zoom * self.c.f))]
            self.assertLessEqual(max(pe.poly_dist(p, pix) for p in scr), 0.5 * pe.PASSES[pname]["tol"], pname)
            self.assertLessEqual(len(new), 0.6 * len(old), pname)

    def test_batches_respect_action_budget_and_fill_it(self):
        strokes = [{"id": f"r{i}", "pass": "refine", "pts": pe.catmull([(1000 + i, 300), (1100, 400 + i), (1200, 300)])}
                   for i in range(120)]
        bs = pe.make_batches(strokes, self.safe, self.c)
        counts = []
        for b in bs:
            v = pe.View(b["center"][0] - 400, -b["center"][1] + 300, b["zoom"])
            n = sum(len(pe.stroke_actions(s["pts"], v, self.c, tol=pe.sample_tol("refine"))[0]) for s in b["strokes"])
            counts.append(n)
            self.assertLessEqual(n, pe.MAX_ACTIONS + 4)     # exact count (rounding may differ by a pixel)
        self.assertGreaterEqual(sum(counts[:-1]) / max(1, len(counts) - 1), 0.8 * pe.MAX_ACTIONS)  # few round trips


class Verification(unittest.TestCase):
    def test_deviation_zero_for_identical_and_detects_shift(self):
        a = [(0, 0), (100, 0), (100, 100)]
        self.assertLess(pe.deviation(a, a), 1e-9)
        shifted = [(x + 40, y + 20) for x, y in a]
        self.assertGreater(pe.deviation(a, shifted), pe.tolerance(0.58, pe.Calib()))

    def test_flatten_bezier_straight(self):
        pts = [[0, 0, 0, 0, 0, 0], [100, 0, 100, 0, 100, 0]]
        line = pe.flatten_bezier(pts, False)
        self.assertEqual(line[0], (0, 0))
        self.assertEqual(line[-1], (100, 0))

    def test_icp_offset_ignores_trimmed_ends(self):
        exp = [(0, 0), (100, 0), (100, 100)]
        drawn = [(12 + 3, 0 + 5), (100 + 3, 0 + 5), (100 + 3, 80 + 5)]     # shifted (3,5), both ends trimmed
        dx, dy = pe.icp_offset([(exp, drawn)])
        self.assertAlmostEqual(dx, 3, delta=0.6)
        self.assertAlmostEqual(dy, 5, delta=0.6)

    def test_calib_nudge_small_consistent_offset_is_applied_damped(self):
        exp = [(0, 0), (100, 0), (100, 100)]
        ok = [(exp, [(x + 2, y + 1) for x, y in exp])]
        n = pe.calib_nudge(ok, n_drawn=1, n_fresh=1, n_bad=0, s=1.0)
        self.assertAlmostEqual(n[0], -1.4, delta=0.3)
        self.assertAlmostEqual(n[1], -0.7, delta=0.3)

    def test_calib_nudge_refuses_after_focus_loss(self):
        # batch 17 in the live run: 3 strokes missing, 8 drifted 12-160 px -> must NOT touch calibration
        exp = [(0, 0), (100, 0), (100, 100)]
        ok = [(exp, [(x + 2, y + 1) for x, y in exp])]
        self.assertIsNone(pe.calib_nudge(ok, n_drawn=11, n_fresh=8, n_bad=0, s=1.0))   # paths missing
        self.assertIsNone(pe.calib_nudge(ok, n_drawn=11, n_fresh=11, n_bad=8, s=1.0))  # most strokes drifted
        self.assertIsNone(pe.calib_nudge([], n_drawn=3, n_fresh=3, n_bad=3, s=1.0))    # nothing trustworthy

    def test_calib_nudge_is_capped(self):
        exp = [(0, 0), (100, 0), (100, 100)]
        ok = [(exp, [(x + 40, y) for x, y in exp])]
        n = pe.calib_nudge(ok, n_drawn=1, n_fresh=1, n_bad=0, s=1.0)
        self.assertLessEqual(math.hypot(*n), pe.MAX_NUDGE + 1e-9)

    def test_match_paths_survives_a_dropped_stroke(self):
        # live run batch 17/19: tiny strokes made no path, so naming by draw order mislabelled every later
        # path (12->160 px "drift" on correctly drawn strokes). Matching must use geometry.
        planned = {"tiny": [(0, 0), (6, 1)],
                   "b": [(100, 0), (160, 40)],
                   "c": [(300, 10), (360, 60)]}
        drawn = [[(101, 1), (161, 41)], [(301, 11), (361, 61)]]          # "tiny" never became a path
        m, missing, extra = pe.match_paths(planned, drawn)
        self.assertEqual({sid for _, sid, _ in m}, {"b", "c"})
        self.assertEqual(dict((i, sid) for i, sid, _ in m), {0: "b", 1: "c"})
        self.assertTrue(all(dev < 2 for _, _, dev in m))
        self.assertEqual(missing, ["tiny"])
        self.assertEqual(extra, [])

    def test_match_paths_flags_unplanned_path(self):
        planned = {"b": [(100, 0), (160, 40)]}
        drawn = [[(101, 1), (161, 41)], [(900, 900), (950, 990)]]       # a stray path (e.g. a focus-loss mark)
        m, missing, extra = pe.match_paths(planned, drawn)
        self.assertEqual([(i, sid) for i, sid, _ in m], [(0, "b")])
        self.assertEqual(extra, [1])

    def test_fit_offset(self):
        pairs = [((0, 0), (3, -2)), ((10, 10), (13, 8))]
        self.assertEqual(pe.fit_offset(pairs), (3, -2))


class NextCommand(unittest.TestCase):
    def test_order_check_then_requeue_then_step_then_done(self):
        cfg = {"batches": [{"drawn": ["a"]}, {}], "done": [], "redo": []}
        self.assertEqual(pe.next_actions(cfg), [("check", 0), ("step", 1)])
        cfg = {"batches": [{"drawn": ["a"]}, {"drawn": ["b"]}], "done": [0, 1], "redo": ["x"]}
        self.assertEqual(pe.next_actions(cfg), [("requeue",), ("step", 2)])
        cfg = {"batches": [{"drawn": ["a"]}], "done": [0], "redo": []}
        self.assertEqual(pe.next_actions(cfg), [("done",)])

    def test_unchecked_batch_is_always_checked_before_drawing_more(self):
        cfg = {"batches": [{"drawn": ["a"]}, {"drawn": ["b"]}, {}], "done": [0], "redo": ["z"]}
        self.assertEqual(pe.next_actions(cfg)[0], ("check", 1))


class Jsx(unittest.TestCase):
    def test_prepare_survives_negative_calibration(self):
        code = pe.jsx_prepare("L", "refine", (100, 200), 1.4, pe.DEFAULT_SAFE, pe.Calib(-0.5, -3.0, 0.75))
        self.assertNotIn("--", code.split("J({")[-1].replace("-->", ""))


class Lint(unittest.TestCase):
    def test_flags_amateur_plan(self):
        loop = pe.catmull([(0, 0), (300, 0), (300, 300), (0, 300)], closed=True)
        plan = {"strokes": [{"id": "a", "pass": "construct", "pts": [(0, 0), (2000, 0)]},
                            {"id": "b", "pass": "refine", "pts": loop}]}
        w = "\n".join(pe.lint(plan))
        self.assertIn("construction/gesture ink", w)
        self.assertIn("closed loop", w)
        self.assertIn("no accent pass", w)
        self.assertIn("no hatch pass", w)

    def test_clean_plan(self):
        plan = {"strokes": [{"id": "c", "pass": "construct", "pts": [(0, 0), (100, 0)]},
                            {"id": "r", "pass": "refine", "pts": [(0, 0), (300, 10)]},
                            {"id": "a", "pass": "accent", "pts": [(0, 0), (200, 0)]},
                            {"id": "h", "pass": "hatch", "pts": [(0, 0), (60, 30)]}]}
        self.assertEqual(pe.lint(plan), [])


if __name__ == "__main__":
    unittest.main()
