#!/usr/bin/env python3
"""Unit tests for scripts/opencode_maintenance.py (pure, offline functions).

No network access: fetch_* error paths are exercised by monkeypatching
urlopen, and the fallback-score cache is isolated per test.
Run with: python3 -m unittest discover -s tests -v
"""

import csv
import io
import json
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import opencode_maintenance as m  # noqa: E402


class ToFloatTest(unittest.TestCase):
    def test_values(self):
        self.assertEqual(m._to_float("3.5"), 3.5)
        self.assertEqual(m._to_float(2), 2.0)
        self.assertIsNone(m._to_float(None))
        self.assertIsNone(m._to_float(""))
        self.assertIsNone(m._to_float("abc"))
        self.assertIsNone(m._to_float(object()))


class ParseLivebenchCsvTest(unittest.TestCase):
    def test_aggregates_subscores_and_overall(self):
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["model", "code_completion", "python", "math_comp", "paraphrase"])
        w.writerow(["alpha", "80", "90", "70", "60"])
        w.writerow(["beta", "50", "", "bad", "40"])
        w.writerow(["", "10", "10", "10", "10"])  # skipped: no model
        result = m.parse_livebench_csv(buf.getvalue())
        self.assertAlmostEqual(result["alpha"]["coding"], 85.0)
        self.assertAlmostEqual(result["alpha"]["reasoning"], 70.0)
        self.assertAlmostEqual(result["alpha"]["overall"], 75.0)
        self.assertIn("coding", result["beta"])
        self.assertNotIn("reasoning", result["beta"])  # no numeric values
        self.assertNotIn("", result)

    def test_bad_csv_returns_empty(self):
        self.assertEqual(m.parse_livebench_csv("not,a,csv\n\x00\x01"), {})


class FormatModelWithScoreTest(unittest.TestCase):
    def test_all_shapes(self):
        self.assertEqual(m.format_model_with_score(None, 90), "—")
        self.assertEqual(m.format_model_with_score("", 90), "—")
        self.assertEqual(m.format_model_with_score("a/b", None), "`a/b`")
        self.assertEqual(m.format_model_with_score("a/b", None, cost="Free"), "`a/b` (Free)")
        self.assertEqual(m.format_model_with_score("a/b", 88.5), "`a/b` (88.5)")
        self.assertEqual(
            m.format_model_with_score("a/b", 88.5, score_suffix="+2%", cost="$1/$2"),
            "`a/b` (88.5+2%, $1/$2)",
        )


class AddModelPrefixTest(unittest.TestCase):
    def test_rules(self):
        self.assertEqual(m._add_model_prefix(""), "")
        self.assertEqual(m._add_model_prefix("a/b"), "a/b")
        self.assertEqual(m._add_model_prefix("x", engine="opencode-go"), "opencode-go/x")
        self.assertEqual(m._add_model_prefix("x-free"), "opencode/x-free")
        self.assertEqual(m._add_model_prefix("x", {"x"}), "opencode-go/x")
        self.assertEqual(m._add_model_prefix("x", set()), "opencode/x")
        self.assertEqual(m._add_model_prefix("x", None), "opencode/x")


class FetchHelpersTest(unittest.TestCase):
    def test_fetch_json_error_returns_none(self):
        with patch.object(m, "urlopen", side_effect=URLError("down")):
            self.assertIsNone(m.fetch_json("http://x"))

    def test_fetch_text_error_returns_none(self):
        with patch.object(m, "urlopen", side_effect=URLError("down")):
            self.assertIsNone(m.fetch_text("http://x"))

    def test_fetch_livebench_csv_falls_back_to_mirror(self):
        calls = []

        def fake(url, timeout=15):
            calls.append(url)
            return "csv-data" if "raw.githubusercontent" in url else None

        with patch.object(m, "fetch_text", side_effect=fake):
            self.assertEqual(m.fetch_livebench_csv("2024_01_01"), "csv-data")
            self.assertEqual(len(calls), 2)

    def test_fetch_livebench_csv_prefers_primary(self):
        with patch.object(m, "fetch_text", return_value="primary"):
            self.assertEqual(m.fetch_livebench_csv("2024_01_01"), "primary")

    def test_discover_v2_releases_does_not_depend_on_bundle_variable_name(self):
        html = '<script src="./static/js/main.4228bafc.js"></script>'
        js = 'const releases=["20261014","20261025"];'

        def fake(url, timeout=15):
            return html if url == f"{m.LIVEBENCH_BASE}/" else js

        with patch.object(m, "fetch_text", side_effect=fake):
            self.assertEqual(m._discover_v2_releases(), ["20261025", "20261014"])


class HtmlTableParserTest(unittest.TestCase):
    def test_extracts_tables(self):
        html = (
            "<table><tr><th>Name</th><th>Input</th></tr>"
            "<tr><td> Foo  Bar </td><td>$0.30</td></tr></table>"
            "<p>noise</p>"
        )
        p = m._HtmlTableParser()
        p.feed(html)
        self.assertEqual(p.tables, [[["Name", "Input"], ["Foo Bar", "$0.30"]]])

    def test_ignores_cells_outside_tables(self):
        p = m._HtmlTableParser()
        p.feed("<td>orphan</td><tr><td>norow</td></tr>")
        self.assertEqual(p.tables, [])


class PricingCellTest(unittest.TestCase):
    def test_normalise(self):
        self.assertIsNone(m._parse_price_cell(""))
        self.assertIsNone(m._parse_price_cell(" - "))
        self.assertIsNone(m._parse_price_cell("-"))
        self.assertEqual(m._parse_price_cell("Free"), "Free")
        self.assertEqual(m._parse_price_cell("  $0.30 "), "$0.30")

    def test_display_to_id(self):
        name_to_id = {"GPT 5.6 Sol": "gpt-5.6-sol"}
        self.assertEqual(
            m._pricing_display_to_id("GPT 5.6 Sol (≤ 272K tokens)", name_to_id),
            "gpt-5.6-sol",
        )
        self.assertEqual(m._pricing_display_to_id("Some New Model!", {}), "some-new-model")
        self.assertIsNone(m._pricing_display_to_id("((()))", {}))


class PriceValueTest(unittest.TestCase):
    def test_parse(self):
        self.assertIsNone(m._parse_price_value(None))
        self.assertIsNone(m._parse_price_value(""))
        self.assertIsNone(m._parse_price_value("-"))
        self.assertEqual(m._parse_price_value("Free"), 0.0)
        self.assertEqual(m._parse_price_value("free"), 0.0)
        self.assertEqual(m._parse_price_value("$1.50"), 1.5)
        self.assertEqual(m._parse_price_value("$2 / 1M"), 2.0)
        self.assertIsNone(m._parse_price_value("n/a"))


class PriceLookupTest(unittest.TestCase):
    def test_build_and_lookup(self):
        zen = [
            {"id": "model-a", "pricing": {"input": "$1.00", "output": "$2.00"}},
            {"id": "model-b", "pricing": {}},
            {"id": "model-c-free", "pricing": {}},
        ]
        lookup = m._build_price_lookup(zen, free_ids={"model-c-free", "ghost-free"})
        self.assertEqual(lookup["model-a"], {"input": 1.0, "output": 2.0})
        # free-tier ids without published prices default to Free
        self.assertEqual(lookup["model-c-free"], {"input": 0.0, "output": 0.0})
        self.assertEqual(lookup["ghost-free"], {"input": 0.0, "output": 0.0})
        # normalised lookup strips provider prefix / -free suffix
        self.assertEqual(
            m._lookup_price("opencode/model-a", lookup), (1.0, 2.0)
        )
        self.assertEqual(m._lookup_price("model-a-free", lookup), (1.0, 2.0))
        self.assertEqual(m._lookup_price("unknown", lookup), (None, None))
        self.assertEqual(m._lookup_price("", lookup), (None, None))
        self.assertEqual(m._lookup_price("model-a", None), (None, None))
        # paid model without pricing stays unknown
        self.assertEqual(m._lookup_price("model-b", lookup), (None, None))

    def test_skips_empty_ids(self):
        self.assertEqual(m._build_price_lookup([{"id": ""}, {}], free_ids={" "}), {})

    def test_native_cost_fallback(self):
        go = [{"id": "hy4", "cost": {"text": {
            "input": {"price": 0.834}, "output": {"price": 2.501},
        }}}]
        lookup = m._build_price_lookup([], go_models=go)
        self.assertEqual(lookup["hy4"], {"input": 0.834, "output": 2.501})
        self.assertEqual(m._lookup_price("opencode-go/hy4", lookup), (0.834, 2.501))

    def test_docs_pricing_wins_over_native_cost(self):
        go = [{
            "id": "go-pro",
            "pricing": {"input": "$0.30 $0.12", "output": "$1.20 $0.48"},
            "cost": {"text": {"input": {"price": 1.0}, "output": {"price": 4.0}}},
        }]
        lookup = m._build_price_lookup([], go_models=go)
        self.assertEqual(m._lookup_price("go-pro", lookup), (0.30, 1.20))

    def test_native_cost_zero_is_free_not_unknown(self):
        go = [{"id": "hungerg-free", "cost": {"text": {
            "input": {"price": 0}, "output": {"price": 0},
        }}}]
        lookup = m._build_price_lookup([], go_models=go)
        self.assertEqual(lookup["hungerg-free"], {"input": 0.0, "output": 0.0})


class NativePricingTest(unittest.TestCase):
    def test_native_pricing_from_catalog_cost(self):
        row = m._native_pricing({"cost": {"text": {
            "input": {"price": 2.0, "cache": {"read": 0.1}},
            "output": {"price": 10.0},
        }}})
        self.assertEqual(row["input"], "$2.0")
        self.assertEqual(row["output"], "$10.0")
        self.assertEqual(row["cached_read"], "$0.1")
        self.assertFalse(row["free"])
        self.assertEqual(row["source"], "native-cost")

    def test_native_pricing_zero_cost_is_free(self):
        row = m._native_pricing({"cost": {"text": {
            "input": {"price": 0}, "output": {"price": 0},
        }}})
        self.assertTrue(row["free"])
        self.assertEqual(row["input"], "Free")
        self.assertEqual(row["output"], "Free")
        self.assertEqual(m._parse_price_value(row["input"]), 0.0)

    def test_native_pricing_missing_cost_is_none(self):
        self.assertIsNone(m._native_pricing({}))
        self.assertIsNone(m._native_pricing({"cost": {}}))

    def test_native_pricing_ignores_future_multipliers(self):
        # The API publishes the current rate; a later multiplier doubles it.
        # The docs cell shows both "$4.00 $2.00" — the native value must win.
        row = m._native_pricing({"cost": {
            "text": {"input": {"price": 2}, "output": {"price": 10}},
            "multipliers": [{"when": {"date": {"gte": "2026-12-01"}}, "factor": 2}],
        }})
        self.assertEqual(m._parse_price_value(row["input"]), 2.0)
        self.assertEqual(m._parse_price_value(row["output"]), 10.0)


class ModelLimitTest(unittest.TestCase):
    def test_native_limits_and_go_allowance(self):
        info = m._model_limit_fields({
            "limit": {"context": 1000000, "output": 384000},
            "go": {"monthly_usage": {"go": 60, "go-plus": 240, "go-teams": 65}},
        })
        self.assertEqual(info, {
            "output": 384000,
            "monthly_usage": {"go": 60, "go-plus": 240, "go-teams": 65},
        })

    def test_missing_limits_are_none(self):
        self.assertEqual(m._model_limit_fields({}), {"output": None, "monthly_usage": None})
        self.assertEqual(
            m._model_limit_fields({"limit": {"output": 0}, "go": {"monthly_usage": None}}),
            {"output": None, "monthly_usage": None},
        )

    def test_capability_map_uses_local_catalog(self):
        caps = m.build_capability_map(
            ["hy4"], None, {},
            [{"id": "hy4", "limit": {"output": 256000},
              "go": {"monthly_usage": {"go": 60}}}],
        )
        self.assertEqual(caps["hy4"]["output"], 256000)
        self.assertEqual(caps["hy4"]["monthly_usage"], {"go": 60})

    def test_registry_carries_caps(self):
        catalog = {"models": [{
            "provider": "opencode-go", "id": "hy4", "canonical": "hy4",
            "blended_cost": 1.0, "context": 1000000, "output": 256000,
            "monthly_usage": {"go": 60}, "media_in": ["text"],
        }]}
        variant = m.build_model_registry(catalog)["models"]["hy4"]["variants"][0]
        self.assertEqual(variant["output"], 256000)
        self.assertEqual(variant["monthly_usage"], {"go": 60})


class CostBlendTest(unittest.TestCase):
    def test_defaults_and_overrides(self):
        self.assertEqual(m._resolve_cost_blend(None), (0.75, 0.25))
        self.assertEqual(
            m._resolve_cost_blend({"cost_blend": {"input_weight": 1, "output_weight": 3}}),
            (0.25, 0.75),
        )
        # invalid global weights fall back to defaults
        self.assertEqual(
            m._resolve_cost_blend({"cost_blend": {"input_weight": "x"}}),
            (0.75, 0.25),
        )
        # zero total falls back to defaults
        self.assertEqual(
            m._resolve_cost_blend({"cost_blend": {"input_weight": 0, "output_weight": 0}}),
            (0.75, 0.25),
        )
        # per-task override wins
        tts = [{"name": "t", "cost_blend": {"input_weight": 1, "output_weight": 1}}]
        self.assertEqual(
            m._resolve_cost_blend({}, task_types=tts, task_type="t"), (0.5, 0.5)
        )

    def test_get_model_cost(self):
        lookup = {"a": {"input": 1.0, "output": 3.0}}
        self.assertEqual(
            m.get_model_cost("a", lookup, 0.75, 0.25),
            {"input": 1.0, "output": 3.0, "blended": 1.5},
        )
        self.assertEqual(
            m.get_model_cost("missing", lookup)["blended"], None
        )

    def test_format_cost_pair(self):
        self.assertEqual(m.format_cost_pair(0.0, 0.0), "Free")
        self.assertEqual(m.format_cost_pair(1.0, 2.0), "$1/$2")
        self.assertEqual(m.format_cost_pair(1.5, None), "$1.5 in")
        self.assertEqual(m.format_cost_pair(None, 2.0), "$2 out")
        self.assertEqual(m.format_cost_pair(None, None), "—")


class PickCheapestTest(unittest.TestCase):
    def test_empty(self):
        self.assertIsNone(m._pick_cheapest_within_threshold([], 5))

    def test_cheapest_within_threshold_wins(self):
        scored = [("a", 100.0, 10.0), ("b", 99.0, 1.0), ("c", 50.0, 0.1)]
        self.assertEqual(m._pick_cheapest_within_threshold(scored, 5), "b")

    def test_nonpositive_top_picks_best_score(self):
        scored = [("a", 0.0, 5.0), ("b", -1.0, 1.0)]
        self.assertEqual(m._pick_cheapest_within_threshold(scored, 5), "a")

    def test_unknown_costs_sort_last(self):
        scored = [("a", 100.0, None), ("b", 99.0, 2.0)]
        self.assertEqual(m._pick_cheapest_within_threshold(scored, 5), "b")


class NormaliseAndScoreTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_normalise(self):
        self.assertEqual(
            m._normalise_model_for_lookup("OpenCode-Go/DeepSeek-V4-FREE "), "deepseek-v4"
        )
        self.assertEqual(m._normalise_model_for_lookup("plain"), "plain")

    def test_lb_models_unwrap(self):
        self.assertEqual(m._lb_models("nope"), {})
        self.assertEqual(
            m._lb_models({"models": {"a": {"overall": 1}}}), {"a": {"overall": 1}}
        )
        self.assertEqual(
            m._lb_models({"_src": "x", "a": {"overall": 1}}), {"a": {"overall": 1}}
        )

    def test_livebench_exact_and_fuzzy(self):
        lb = {"models": {"deepseek-v4": {"overall": 80.0}}}
        self.assertEqual(
            m.get_model_score("opencode/deepseek-v4-free", lb, "overall"), 80.0
        )
        # substring fallback also matches
        self.assertEqual(m.get_model_score("deepseek", lb, "overall"), 80.0)
        self.assertIsNone(m.get_model_score("unknown-xyz", lb, "overall"))

    def test_fallback_scores(self):
        m._FALLBACK_CACHE = {"foo": {"overall": 70.0}, "bar-free": {"overall": 71.0}}
        lb = {"models": {}}
        self.assertEqual(m.get_model_score("foo", lb, "overall"), 70.0)
        self.assertEqual(m.get_model_score("bar", lb, "overall"), 71.0)
        self.assertEqual(m.get_model_source("foo", lb), "fallback")
        self.assertEqual(m.get_model_source("nope", lb), "missing")
        self.assertEqual(m.get_model_source("x", {"models": {"x": {"overall": 1}}}), "livebench")


class BestModelsTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_unknown_task_type(self):
        self.assertEqual(m.get_best_models_for_task("nope", [], [], {}, []), (None, None))

    def test_best_score_per_tier(self):
        lb = {
            "models": {
                "free-a": {"overall": 90.0},
                "free-b": {"overall": 80.0},
                "go-a": {"overall": 95.0},
            }
        }
        tts = [{"name": "t", "priority": "overall"}]
        free = [{"id": "free-a"}, {"id": "free-b"}]
        go = [{"id": "go-a"}]
        self.assertEqual(
            m.get_best_models_for_task("t", free, go, lb, tts), ("free-a", "go-a")
        )

    def test_no_scores_returns_defaults(self):
        tts = [{"name": "review", "priority": "overall"}]
        best = m.get_best_models_for_task("review", [{"id": "x"}], [{"id": "y"}], {"models": {}}, tts)
        self.assertEqual(best, ("nemotron-3-ultra-free", "deepseek-v4-pro"))

    def test_blended_selector_picks_cheaper_within_threshold(self):
        lb = {"models": {"f1": {"overall": 100.0}, "f2": {"overall": 99.0}, "g1": {"overall": 100.0}}}
        tts = [{"name": "t", "priority": "overall"}]
        free = [{"id": "f1"}, {"id": "f2"}]
        go = [{"id": "g1"}]
        lookup = {
            "f1": {"input": 10.0, "output": 10.0},
            "f2": {"input": 1.0, "output": 1.0},
            "g1": {"input": 5.0, "output": 5.0},
        }
        best_free, best_go = m.get_best_models_for_task(
            "t", free, go, lb, tts, lookup, (0.75, 0.25), 5
        )
        self.assertEqual((best_free, best_go), ("f2", "g1"))


class FreeFirstRuleTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_passthrough_when_missing(self):
        self.assertEqual(m.apply_free_first_rule("", "g", {}, "overall"), ("", "g"))

    def test_free_wins_within_threshold(self):
        lb = {"models": {"f": {"overall": 99.0}, "g": {"overall": 100.0}}}
        self.assertEqual(
            m.apply_free_first_rule("f", "g", lb, "overall", 5.0), ("f", "f")
        )

    def test_paid_kept_when_gap_too_large(self):
        lb = {"models": {"f": {"overall": 80.0}, "g": {"overall": 100.0}}}
        self.assertEqual(
            m.apply_free_first_rule("f", "g", lb, "overall", 5.0), ("f", "g")
        )


class ChangelogAndTreeDatesTest(unittest.TestCase):
    def test_parse_changelog_dates(self):
        text = "## x\n### 2024-02-01\n### 2024-01-15\n"
        with patch.object(m, "fetch_text", return_value=text):
            self.assertEqual(
                m._parse_changelog_dates(), ["2024_02_01", "2024_01_15"]
            )

    def test_parse_changelog_none(self):
        with patch.object(m, "fetch_text", return_value=None):
            self.assertEqual(m._parse_changelog_dates(), [])

    def test_discover_dates_from_tree(self):
        payload = {
            "tree": [
                {"path": "public/table_2024_02_01.csv"},
                {"path": "public/other.txt"},
                {"path": "public/table_2024_01_01.csv"},
            ]
        }
        with patch.object(m, "fetch_json", return_value=payload):
            self.assertEqual(
                m._discover_dates_from_tree(), ["2024_02_01", "2024_01_01"]
            )

    def test_discover_dates_empty(self):
        with patch.object(m, "fetch_json", return_value=None):
            self.assertEqual(m._discover_dates_from_tree(), [])

    def test_snapshot_dates_fallback_chain(self):
        with (
            patch.object(m, "_discover_dates_from_tree", return_value=["a"]),
            patch.object(m, "_parse_changelog_dates") as changelog,
        ):
            self.assertEqual(m.get_livebench_snapshot_dates(), ["a"])
            changelog.assert_not_called()
        with (
            patch.object(m, "_discover_dates_from_tree", return_value=[]),
            patch.object(m, "_parse_changelog_dates", return_value=["b"]),
        ):
            self.assertEqual(m.get_livebench_snapshot_dates(), ["b"])


class ZenPricingParseTest(unittest.TestCase):
    HTML = (
        "<table><tr><th>Model</th><th>Model ID</th><th>Endpoint</th></tr>"
        "<tr><td>Foo</td><td>foo</td>"
        "<td>https://opencode.ai/zen/v1/responses</td></tr></table>"
        "<table><tr><th>Model</th><th>Input</th><th>Output</th></tr>"
        "<tr><td>Foo</td><td>Free</td><td>Free</td></tr>"
        "<tr><td>Bar (&le; 1K)</td><td>$0.30</td><td>-</td></tr>"
        "<tr><td></td><td>$1</td><td>$2</td></tr></table>"
    )

    def test_unreachable_returns_none(self):
        with patch.object(m, "fetch_text", return_value=None):
            self.assertIsNone(m.fetch_zen_pricing())

    def test_parses_tables(self):
        with patch.object(m, "fetch_text", return_value=self.HTML):
            pricing, endpoints = m.fetch_zen_pricing()
        self.assertTrue(pricing["foo"]["free"])
        self.assertEqual(pricing["foo"]["input"], "Free")
        self.assertIn("tiers", pricing["bar"])
        self.assertEqual(pricing["bar"]["output"], None)
        self.assertEqual(
            endpoints["foo"], "https://opencode.ai/zen/v1/responses"
        )

    def test_no_pricing_table_returns_empty(self):
        with patch.object(m, "fetch_text", return_value="<table></table>"):
            self.assertEqual(m.fetch_zen_pricing(), ({}, {}))


class RankModelsTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_ranking_order_and_costs(self):
        lb = {"models": {"a": {"overall": 90.0}, "b": {"overall": 90.0}, "c": {"overall": 80.0}}}
        lookup = {
            "a": {"input": 2.0, "output": 2.0},
            "b": {"input": 1.0, "output": 1.0},
            "c": {"input": 1.0, "output": 1.0},
        }
        ranked = m._rank_models_for_config(
            ["a", "b", "c", "zzz-qqq"], lb, "overall", lookup, (0.5, 0.5), engine="opencode-go"
        )
        self.assertEqual([r["model"] for r in ranked], ["opencode-go/b", "opencode-go/a", "opencode-go/c"])
        self.assertEqual(ranked[0]["blended_cost"], 1.0)

    def test_no_price_lookup_gives_none_costs(self):
        lb = {"models": {"a": {"overall": 90.0}}}
        ranked = m._rank_models_for_config(["a"], lb, "overall", None, (0.5, 0.5), engine="opencode")
        self.assertEqual(ranked[0]["blended_cost"], None)


class ScoreAllZenTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_rank_and_value(self):
        lb = {"models": {"a": {"overall": 90.0}, "b": {"overall": 80.0}}}
        lookup = {"a": {"input": 3.0, "output": 3.0}, "b": {"input": 0.0, "output": 0.0}}
        out = m.score_all_zen_models(
            [{"id": "a"}, {"id": "b"}], lb, [{"name": "t", "priority": "overall"}], lookup, (0.5, 0.5)
        )
        self.assertEqual([e["model"] for e in out["t"]], ["a", "b"])
        self.assertEqual(out["t"][0]["rank"], 1)
        self.assertAlmostEqual(out["t"][0]["value"], 30.0)
        self.assertIsNone(out["t"][1]["value"])  # free model has no value


class DetectCoverageTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {"stale-model": {"overall": 1.0}}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_issues(self):
        lb = {"models": {"stale-model": {"overall": 90.0}}}
        issues = m.detect_coverage_issues(
            [{"id": "ghost-free"}], [{"id": "paid-x"}],
            lb, {"paid-x": {"input": None, "output": 1.0}},
        )
        self.assertTrue(any(i["model"] == "stale-model" for i in issues["stale_fallback"]))
        models_missing = {i["model"] for i in issues["missing_scores"]}
        self.assertIn("ghost-free", models_missing)
        self.assertIn("paid-x", models_missing)
        self.assertEqual(issues["missing_prices"], [{"model": "paid-x", "tier": "Go (Paid)"}])

    def test_duplicate_free_and_go_ids_reported_once(self):
        # A free id listed in the Go catalog too must yield one missing entry,
        # or the backup benchmark would run twice for the same model.
        issues = m.detect_coverage_issues(
            [{"id": "dup-free"}], [{"id": "dup-free"}], {"models": {}}, None
        )
        reported = [i["model"] for i in issues["missing_scores"]]
        self.assertEqual(reported.count("dup-free"), 1)

    def test_ignores_non_agentic_and_unscorable_models(self):
        issues = m.detect_coverage_issues(
            [
                {"id": "gemini-embedding-2", "type": "embedding"},
                {"id": "gpt-image-2.5", "type": "image"},
                {"id": "hungerg-free", "type": "chat"},
            ],
            [
                {"id": "qwen3-embedding-8b", "type": "embedding"},
                {"id": "tidepool-alpha-free", "type": "chat"},
                {"id": "unscored-chat", "type": "chat"},
            ],
            {"models": {}},
            None,
        )
        reported = [i["model"] for i in issues["missing_scores"]]
        self.assertEqual(reported, ["unscored-chat"])

    def test_decision_models_are_still_checked_for_scores(self):
        # Decision models use v1 fallback scores from their own index; they
        # must stay auditable even though they are not chat models.
        issues = m.detect_coverage_issues(
            [], [{"id": "decision-unscored", "type": "decision"}], {"models": {}}, None
        )
        self.assertIn(
            {"model": "decision-unscored", "tier": "Go (Paid)"},
            issues["missing_scores"],
        )


class CanonicalBaseTest(unittest.TestCase):
    def test_tier_variants(self):
        self.assertEqual(m._canonical_model_base("muse-spark-1.3-contributor"), "muse-spark-1.3")
        self.assertEqual(
            m._canonical_model_base("opencode/muse-spark-1.3-contributor-free"),
            "muse-spark-1.3",
        )
        self.assertEqual(m._canonical_model_base("foo-unlimited"), "foo")
        self.assertEqual(m._canonical_model_base("deepseek-v4-flash-free"), "deepseek-v4-flash")

    def test_effort_suffixes(self):
        self.assertEqual(m._canonical_model_base("muse-spark-1.3-xhigh"), "muse-spark-1.3")
        self.assertEqual(m._canonical_model_base("claude-opus-4-8-max-effort"), "claude-opus-4-8")
        self.assertEqual(m._canonical_model_base("gpt-5-high"), "gpt-5")
        # size tokens are kept: nano/mini are part of the base name
        self.assertEqual(m._canonical_model_base("gpt-5.4-nano-xhigh"), "gpt-5.4-nano")

    def test_nx_and_dates(self):
        self.assertEqual(m._canonical_model_base("foo-2x"), "foo")
        self.assertEqual(m._canonical_model_base("foo-10x"), "foo")
        self.assertEqual(m._canonical_model_base("gpt-5.2-2025-12-11-high"), "gpt-5.2")
        self.assertEqual(m._parse_nx_multiplier("foo-2x"), ("foo", 2))
        self.assertIsNone(m._parse_nx_multiplier("foo"))
        self.assertIsNone(m._parse_nx_multiplier("foo-0x"))

    def test_canonical_score_match(self):
        saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}
        try:
            lb = {"models": {"muse-spark-1.3-xhigh": {"overall": 82.4}}}
            self.assertEqual(
                m.get_model_score("muse-spark-1.3-contributor", lb, "overall"), 82.4
            )
            self.assertEqual(
                m.get_model_score("opencode/muse-spark-1.3-contributor-free", lb, "overall"),
                82.4,
            )
            self.assertEqual(
                m.get_model_source("muse-spark-1.3-contributor", lb), "livebench"
            )
        finally:
            m._FALLBACK_CACHE = saved

    def test_canonical_prefers_best_row(self):
        saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}
        try:
            lb = {
                "models": {
                    "muse-spark-1.3-high": {"overall": 70.0},
                    "muse-spark-1.3-xhigh": {"overall": 82.4},
                }
            }
            self.assertEqual(
                m.get_model_score("muse-spark-1.3-contributor", lb, "overall"), 82.4
            )
        finally:
            m._FALLBACK_CACHE = saved


class CanonicalPriceTest(unittest.TestCase):
    def test_variant_fallback(self):
        lookup = {"foo": {"input": 1.0, "output": 2.0}}
        self.assertEqual(m._lookup_price("foo-contributor", lookup), (1.0, 2.0))
        self.assertEqual(m._lookup_price("foo-unlimited", lookup), (1.0, 2.0))
        self.assertEqual(m._lookup_price("opencode/foo-free", lookup), (1.0, 2.0))

    def test_nx_scales_base(self):
        lookup = {"foo": {"input": 1.0, "output": 2.0}}
        self.assertEqual(m._lookup_price("foo-2x", lookup), (2.0, 4.0))
        self.assertEqual(m._lookup_price("foo-3x", lookup), (3.0, 6.0))

    def test_go_models_merged(self):
        zen = [{"id": "base-a", "pricing": {"input": "$1.00", "output": "$2.00"}}]
        go = [{"id": "go-only", "pricing": {"input": "$0.10", "output": "$0.20"}}]
        lookup = m._build_price_lookup(zen, go_models=go)
        self.assertEqual(m._lookup_price("go-only", lookup), (0.1, 0.2))
        self.assertEqual(m._lookup_price("opencode-go/go-only", lookup), (0.1, 0.2))


class GoPricingParseTest(unittest.TestCase):
    HTML = (
        "<table><tr><th>Model</th><th>Model ID</th></tr>"
        "<tr><td>Muse Spark 1.3 Contributor</td><td>muse-spark-1.3-contributor</td></tr></table>"
        "<table><tr><th>Model</th><th>Input</th><th>Output</th>"
        "<th>Cached Read</th><th>Cached Write</th><th>Usage</th></tr>"
        "<tr><td>Muse Spark 1.3 Contributor</td><td>$0.10</td><td>$0.20</td>"
        "<td>$0.002</td><td>-</td><td>$60</td></tr></table>"
    )

    def test_parse_go_table_with_usage_column(self):
        pricing, endpoints = m._parse_pricing_html(self.HTML)
        self.assertEqual(pricing["muse-spark-1.3-contributor"]["input"], "$0.10")
        self.assertEqual(pricing["muse-spark-1.3-contributor"]["output"], "$0.20")
        self.assertIsNone(pricing["muse-spark-1.3-contributor"]["cached_write"])
        # No Endpoint column in this table -> no endpoint entries.
        self.assertEqual(endpoints, {})

    def test_fetch_go_pricing_unreachable(self):
        with patch.object(m, "fetch_text", return_value=None):
            self.assertIsNone(m.fetch_go_pricing())

    def test_fetch_go_pricing_parses(self):
        with patch.object(m, "fetch_text", return_value=self.HTML):
            result = m.fetch_go_pricing()
        assert result is not None
        pricing, _ = result
        self.assertIn("muse-spark-1.3-contributor", pricing)


class ConsoleCandidateMergeTest(unittest.TestCase):
    INVENTORY = {
        "providers": [
            {
                "conn_id": "opencode",
                "name": "OpenCode",
                "slug": "opencode",
                "built_in": True,
                "models": [
                    {
                        "id": "zen-extra-free",
                        "pricing": {"input": "Free", "output": "Free"},
                        "endpoint": "https://opencode.ai/inference/openai/v1",
                        "wire": "chat",
                    }
                ],
            },
            {
                "conn_id": "console-vercel-ai-gateway",
                "name": "Vercel AI Gateway",
                "slug": "vercel-ai-gateway",
                "built_in": False,
                "models": [
                    {
                        "id": "meta/muse-ember-1.1",
                        "pricing": {"input": "Free", "output": "Free"},
                        "endpoint": "https://opencode.ai/inference/custom/conn_v",
                    },
                    {
                        "id": "scaledown/toolcall",
                        "pricing": {"input": "$1", "output": "$2"},
                        "endpoint": None,
                    },
                ],
            },
        ]
    }

    def test_console_extras_and_partner_rows(self):
        all_zen, free, go, partners = m.merge_console_candidates(
            [{"id": "zen-a"}], [{"id": "free-a"}], [{"id": "go-a"}], self.INVENTORY
        )
        zen_ids = {r["id"] for r in all_zen}
        self.assertIn("zen-extra-free", zen_ids)
        self.assertIn("zen-extra-free", {r["id"] for r in free})
        # Partners stay out of the engine tier lists; the caller places them.
        self.assertNotIn("vercel-ai-gateway/meta/muse-ember-1.1", {r["id"] for r in go})
        self.assertNotIn("vercel-ai-gateway/meta/muse-ember-1.1", {r["id"] for r in free})
        by_id = {r["id"]: r for r in partners}
        free_row = by_id["vercel-ai-gateway/meta/muse-ember-1.1"]
        self.assertTrue(free_row["free"])
        self.assertTrue(free_row["console"])
        self.assertEqual(free_row["endpoint"], "https://opencode.ai/inference/custom/conn_v")
        paid_row = by_id["vercel-ai-gateway/scaledown/toolcall"]
        self.assertFalse(paid_row["free"])
        # No published api block: the conn-id route is the fallback.
        self.assertEqual(
            paid_row["endpoint"],
            f"{m.CUSTOM_INFERENCE_BASE}/console-vercel-ai-gateway",
        )

    def test_free_by_suffix_without_pricing(self):
        self.assertTrue(m._is_free_price({"input": None, "output": None}, "foo:free"))
        self.assertTrue(m._is_free_price({"input": None, "output": None}, "foo-free"))
        self.assertFalse(m._is_free_price({"input": None, "output": None}, "foo"))
        self.assertFalse(m._is_free_price({"input": 1.0, "output": 2.0}, "foo-free"))


class EndpointTokenTest(unittest.TestCase):
    def test_known_protocols(self):
        self.assertEqual(
            m._endpoint_token("https://opencode.ai/zen/v1/responses"), "responses"
        )
        self.assertEqual(
            m._endpoint_token("https://opencode.ai/zen/v1/chat/completions"), "chat"
        )
        self.assertEqual(
            m._endpoint_token("https://opencode.ai/zen/v1/messages"), "messages"
        )
        self.assertEqual(
            m._endpoint_token("https://opencode.ai/zen/v1/systemone/"), "systemone"
        )

    def test_unknown_and_empty_return_none(self):
        self.assertIsNone(
            m._endpoint_token("https://opencode.ai/zen/v1/models/gemini-2.5-pro")
        )
        self.assertIsNone(m._endpoint_token(""))
        self.assertIsNone(m._endpoint_token(None))

    def test_google_per_model_routes(self):
        self.assertEqual(
            m._endpoint_token(
                "https://opencode.ai/inference/google/v1beta/models/gemini-4-argon"
            ),
            "google",
        )
        self.assertEqual(
            m._endpoint_token(
                "https://opencode.ai/inference/go/google/v1beta/models/gemini-4-argon-contributor"
            ),
            "google",
        )

    def test_endpoint_base_paths_preserve_model_specific_routes(self):
        self.assertEqual(
            m._endpoint_base_path("https://opencode.ai/inference/google/v1beta/models/gemini-4-argon"),
            "/inference/google",
        )
        self.assertEqual(
            m._endpoint_base_path("https://opencode.ai/inference/anthropic/v1/messages"),
            "/inference/anthropic/v1",
        )
        self.assertEqual(
            m._endpoint_base_path("https://opencode.ai/inference/go/anthropic/v1/messages"),
            "/inference/go/anthropic/v1",
        )
        self.assertEqual(
            m._endpoint_base_path("https://opencode.ai/inference/go/openai/v1/responses"),
            "/inference/go/openai/v1",
        )
        self.assertIsNone(m._endpoint_base_path(""))

    def test_custom_console_route(self):
        url = "https://opencode.ai/inference/custom/conn_01M8VJN74VX1GQM5DTZAJFBDYY"
        self.assertEqual(m._endpoint_token(url), "custom")
        self.assertIn("custom", m.ROUTABLE_TOKENS)
        self.assertEqual(
            m._endpoint_base_path(url),
            "/inference/custom/conn_01M8VJN74VX1GQM5DTZAJFBDYY",
        )
        # A protocol path after the conn id never leaks into the base.
        self.assertEqual(
            m._endpoint_base_path(f"{url}/chat/completions"),
            "/inference/custom/conn_01M8VJN74VX1GQM5DTZAJFBDYY",
        )

    def test_endpoint_url_falls_back_to_canonical_base(self):
        endpoints = {
            "muse-spark-1.2": "https://opencode.ai/zen/v1/responses",
            "plain": "https://opencode.ai/zen/v1/chat/completions",
        }
        self.assertEqual(
            m._endpoint_url_for(endpoints, "muse-spark-1.2"),
            "https://opencode.ai/zen/v1/responses",
        )
        self.assertEqual(
            m._endpoint_url_for(endpoints, "muse-spark-1.2-contributor-free"),
            "https://opencode.ai/zen/v1/responses",
        )
        self.assertEqual(
            m._endpoint_url_for(endpoints, "opencode/plain-free"),
            "https://opencode.ai/zen/v1/chat/completions",
        )
        self.assertIsNone(m._endpoint_url_for(endpoints, "missing-model"))
        self.assertIsNone(m._endpoint_url_for(endpoints, "anything"))


class SmallModelTaskTypeTest(unittest.TestCase):
    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def test_no_scores_returns_small_model_defaults(self):
        tts = [{"name": "small-model", "priority": "instruction_following"}]
        best = m.get_best_models_for_task(
            "small-model", [{"id": "x"}], [{"id": "y"}], {"models": {}}, tts
        )
        self.assertEqual(best, ("deepseek-v4-flash-free", "deepseek-v4-flash"))

    def test_task_types_yaml_defines_small_model(self):
        cfg = m.load_yaml(ROOT / "config" / "task-types.yaml")
        tts = {t["name"]: t for t in cfg.get("task_types", [])}
        self.assertIn("small-model", tts)
        self.assertEqual(tts["small-model"]["priority"], "instruction_following")
        self.assertIn("instruction_following", tts["small-model"]["relevant_subscores"])


class TaskMetaPublishedTest(unittest.TestCase):
    """Task meta (label/description/jev_criteria/agent) publishes inside
    each model-config entry; config/task-types.yaml stays the sole source."""

    def test_matches_task_types_yaml(self):
        import json

        cfg = m.load_yaml(ROOT / "config" / "task-types.yaml")
        data = json.loads((ROOT / "data" / "model-config.json").read_text())
        for t in cfg.get("task_types", []):
            entry = data["task-types"][t["name"]]
            self.assertEqual(entry["label"], t.get("label", t["name"]), t["name"])
            self.assertEqual(entry["description"], t.get("description", ""), t["name"])
            self.assertEqual(
                entry["jev_criteria"],
                str(t.get("jev_criteria", "") or "").strip(),
                t["name"],
            )
            if str(t.get("agent", "") or "").strip():
                self.assertEqual(entry["agent"], str(t["agent"]).strip(), t["name"])
            else:
                self.assertNotIn("agent", entry, t["name"])

    def test_generate_publishes_meta_and_slim_ranked_rows(self):
        import json
        import tempfile

        free_models = [{"id": "f-a", "endpoint": "https://opencode.ai/inference/openai/v1/chat/completions"}]
        livebench = {"models": {"f-a": {"overall": 90.0}}}
        catalog = {"models": [
            {"provider": "opencode", "id": "f-a", "canonical": "f-a", "blended_cost": 0},
        ]}
        registry = m.build_model_registry(catalog, livebench)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "model-config.json"
            with patch.object(m, "MODEL_CONFIG_PATH", out):
                m.generate_model_config(
                    free_models=free_models,
                    go_models=[],
                    livebench=livebench,
                    task_types=[{
                        "name": "plan", "label": "Plan",
                        "description": "Planning things",
                        "jev_criteria": "Decide structure", "agent": "plan",
                        "priority": "overall",
                    }],
                    threshold_pct=5,
                    go_ids=set(),
                    catalog=catalog,
                    registry=registry,
                )
                data = json.loads(out.read_text())
        entry = data["task-types"]["plan"]
        self.assertEqual(entry["label"], "Plan")
        self.assertEqual(entry["description"], "Planning things")
        self.assertEqual(entry["jev_criteria"], "Decide structure")
        self.assertEqual(entry["agent"], "plan")
        for side in ("go_ranked", "free_ranked"):
            for row in entry[side]:
                self.assertEqual(set(row), {"model", "score"}, side)


class ModelConfigThinkTest(unittest.TestCase):
    """generate_model_config publishes the per-task-type `think` hint."""

    def _generate(self, task_types, tmp):
        import json

        free_models = [
            {"id": "f-a"},
            {"id": "claude-haiku-5-5", "endpoint": "https://opencode.ai/inference/anthropic/v1/messages"},
        ]
        go_models = [
            {"id": "g-a"},
            {"id": "gemini-4-argon", "endpoint": "https://opencode.ai/inference/google/v1beta/models/gemini-4-argon"},
        ]
        livebench = {"models": {
            "f-a": {"overall": 90.0},
            "claude-haiku-5-5": {"overall": 80.0},
            "g-a": {"overall": 95.0},
            "gemini-4-argon": {"overall": 70.0},
        }}
        catalog = {"models": [
            {"provider": "opencode", "id": mid, "canonical": mid, "blended_cost": 0}
            for mid in ("f-a", "claude-haiku-5-5")
        ] + [
            {"provider": "opencode-go", "id": mid, "canonical": mid, "blended_cost": 1}
            for mid in ("g-a", "gemini-4-argon")
        ]}
        registry = m.build_model_registry(catalog, livebench)
        with patch.object(m, "MODEL_CONFIG_PATH", Path(tmp) / "model-config.json"):
            m.generate_model_config(
                free_models=free_models,
                go_models=go_models,
                livebench=livebench,
                task_types=task_types,
                threshold_pct=5,
                go_ids={"g-a", "gemini-4-argon"},
                catalog=catalog,
                registry=registry,
            )
            return json.loads((Path(tmp) / "model-config.json").read_text())

    def test_publishes_valid_think_and_nulls_invalid(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            data = self._generate(
                [
                    {"name": "code", "think": "medium"},
                    {"name": "docs", "think": "HIGH"},
                    {"name": "plan"},  # absent -> null
                    {"name": "generic", "think": "extreme"},  # invalid -> null
                    {"name": "plan-x", "think": "xhigh"},
                    {"name": "small-x", "think": "minimal"},
                    {"name": "generic-x", "think": "default"},
                ],
                tmp,
            )
        types = data["task-types"]
        self.assertEqual(types["code"]["think"], "medium")
        self.assertEqual(types["docs"]["think"], "high")
        self.assertIsNone(types["plan"]["think"])
        self.assertIsNone(types["generic"]["think"])
        self.assertEqual(types["plan-x"]["think"], "xhigh")
        self.assertEqual(types["small-x"]["think"], "minimal")
        self.assertEqual(types["generic-x"]["think"], "default")
        self.assertEqual(data["endpoint_paths"]["opencode/claude-haiku-5-5"], "/inference/anthropic/v1")
        # Google-native rows dispatch as chat through the proxy (native
        # `/inference/google` 404s from OpenCode, see GOOGLE_CHAT_BASE_PATH).
        self.assertEqual(data["endpoints"]["gemini-4-argon"], "chat")
        self.assertEqual(data["endpoint_paths"]["opencode-go/gemini-4-argon"], "/inference/go/openai/v1")

    def test_yaml_think_values_are_valid(self):
        cfg = m.load_yaml(ROOT / "config" / "task-types.yaml")
        for t in cfg.get("task_types", []):
            self.assertIn(
                str(t.get("think") or "").lower(),
                {"default", "minimal", "low", "medium", "high", "xhigh"},
                f"{t['name']} missing/invalid think",
            )

    def test_model_config_matches_yaml_think(self):
        """The committed data/model-config.json carries every yaml think value."""
        import json

        cfg = m.load_yaml(ROOT / "config" / "task-types.yaml")
        yaml_think = {t["name"]: str(t.get("think")).lower() for t in cfg.get("task_types", [])}
        data = json.loads((ROOT / "data" / "model-config.json").read_text())
        self.assertEqual(set(data["task-types"]), set(yaml_think))
        for name, think in yaml_think.items():
            self.assertEqual(data["task-types"][name].get("think"), think, name)


class HfModalityTest(unittest.TestCase):
    def test_multimodal_tags(self):
        self.assertEqual(
            m._hf_modality_from_api(
                {"pipeline_tag": "text-generation", "tags": ["multimodal", "transformers"]}
            ),
            "multimodal",
        )

    def test_text_only(self):
        self.assertEqual(
            m._hf_modality_from_api(
                {"pipeline_tag": "text-generation", "tags": ["text-generation", "code"]}
            ),
            "text-only",
        )

    def test_unknown(self):
        self.assertEqual(m._hf_modality_from_api({}), "unknown")
        self.assertEqual(m._hf_modality_from_api(None), "unknown")
        self.assertEqual(
            m._hf_modality_from_api({"pipeline_tag": "other", "tags": ["x"]}),
            "unknown",
        )


class AaModalityTest(unittest.TestCase):
    def test_text_only(self):
        self.assertEqual(
            m._aa_modality_from_html(
                "Does not support image input. Only supports text input."
            ),
            "text-only",
        )

    def test_multimodal(self):
        self.assertEqual(
            m._aa_modality_from_html("Supports text, image, speech, and video input."),
            "multimodal",
        )

    def test_unknown(self):
        self.assertEqual(m._aa_modality_from_html(""), "unknown")
        self.assertEqual(m._aa_modality_from_html(None), "unknown")
        self.assertEqual(m._aa_modality_from_html("Some unrelated page"), "unknown")


class FallbackModalityMismatchTest(unittest.TestCase):
    def _both(self, mod):
        return lambda _x: mod

    def test_flags_text_only_pair(self):
        out = m.detect_fallback_modality_mismatches(
            {"longcat-2.0": {"vision": 40.0}},
            hf_fetch=self._both("text-only"),
            aa_fetch=self._both("text-only"),
        )
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["model"], "longcat-2.0")
        self.assertEqual(out[0]["suggested_vision"], 5.0)

    def test_single_source_never_flags(self):
        out = m.detect_fallback_modality_mismatches(
            {"longcat-2.0": {"vision": 40.0}},
            hf_fetch=self._both("unknown"),
            aa_fetch=self._both("text-only"),
        )
        self.assertEqual(out, [])

    def test_disagreement_never_flags(self):
        out = m.detect_fallback_modality_mismatches(
            {"longcat-2.0": {"vision": 40.0}},
            hf_fetch=self._both("multimodal"),
            aa_fetch=self._both("text-only"),
        )
        self.assertEqual(out, [])

    def test_consistent_no_flag(self):
        out = m.detect_fallback_modality_mismatches(
            {"mimo-v2.6-pro": {"vision": 50.0}},
            hf_fetch=self._both("multimodal"),
            aa_fetch=self._both("multimodal"),
        )
        self.assertEqual(out, [])

    def test_unmapped_skipped(self):
        out = m.detect_fallback_modality_mismatches(
            {"space-bunny-free": {"vision": 38.0}},
            hf_fetch=self._both("text-only"),
            aa_fetch=self._both("text-only"),
        )
        self.assertEqual(out, [])


class ScoreTableDedupeTest(unittest.TestCase):
    """One row per canonical model, driven by the v2 registry."""

    def setUp(self):
        import tempfile

        self._data_dir = m.DATA_DIR
        self._registry_path = m.MODEL_REGISTRY_PATH
        self._config_path = m.MODEL_CONFIG_PATH
        self._zen_path = m.ZEN_MODELS_PATH
        self._go_path = m.GO_MODELS_PATH
        tmp = Path(tempfile.mkdtemp())
        (tmp / "model-registry-v2.json").write_text(
            json.dumps(
                {
                    "models": {
                        "longcat-2.5-preview-free": {
                            "id": "longcat-2.5-preview-free",
                            "name": "longcat-2.5-preview-free",
                            "variants": [
                                {
                                    "provider": "opencode",
                                    "model": "longcat-2.5-preview-free",
                                    "free": True,
                                    "input_cost": 0.0,
                                    "output_cost": 0.0,
                                    "cost": 0.0,
                                }
                            ],
                        },
                        "only-free": {
                            "id": "only-free",
                            "name": "only-free",
                            "variants": [
                                {"provider": "opencode", "model": "only-free", "free": True}
                            ],
                        },
                        "only-go": {
                            "id": "only-go",
                            "name": "only-go",
                            "variants": [
                                {"provider": "opencode-go", "model": "only-go", "free": False}
                            ],
                        },
                    }
                }
            ),
            encoding="utf-8",
        )
        m.DATA_DIR = tmp
        m.MODEL_REGISTRY_PATH = tmp / "model-registry-v2.json"
        m.MODEL_CONFIG_PATH = tmp / "model-config.json"
        m.ZEN_MODELS_PATH = tmp / "zen_models.json"
        m.GO_MODELS_PATH = tmp / "go_models.json"

    def tearDown(self):
        m.DATA_DIR = self._data_dir
        m.MODEL_REGISTRY_PATH = self._registry_path
        m.MODEL_CONFIG_PATH = self._config_path
        m.ZEN_MODELS_PATH = self._zen_path
        m.GO_MODELS_PATH = self._go_path

    def _rows(self):
        free = [{"id": "longcat-2.5-preview-free"}, {"id": "only-free"}]
        go = [
            {"id": "longcat-2.5-preview-free"},  # Go catalog also lists it
            {"id": "only-go"},
        ]
        table = m.generate_score_reference_table({}, free, go)
        return [
            ln
            for ln in table.splitlines()
            if ln.startswith("| ") and "---" not in ln and "Model Family" not in ln
        ]

    def test_overlap_gets_single_row(self):
        rows = self._rows()
        self.assertEqual(len(rows), 3)
        for mid in ("longcat-2.5-preview-free", "only-free", "only-go"):
            self.assertEqual(sum(1 for ln in rows if mid in ln), 1, mid)

    def test_free_tier_wins_on_overlap(self):
        row = next(ln for ln in self._rows() if "longcat-2.5-preview-free" in ln)
        self.assertIn("Free", row)


class ScoreTableSourceTest(unittest.TestCase):
    """The Overall column reflects every score source, the backup benchmark included."""

    _IDS = ("nobody-free", "fb-free", "lb-model", "bench-free")

    def setUp(self):
        import tempfile

        self._fallback = m._FALLBACK_CACHE
        self._bench = m._BENCHMARK_CACHE
        self._bench_path = m.BENCHMARK_PATH
        self._data_dir = m.DATA_DIR
        self._registry_path = m.MODEL_REGISTRY_PATH
        self._config_path = m.MODEL_CONFIG_PATH
        self._zen_path = m.ZEN_MODELS_PATH
        self._go_path = m.GO_MODELS_PATH
        m._FALLBACK_CACHE = {}
        m._BENCHMARK_CACHE = {}
        tmp = Path(tempfile.mkdtemp())
        (tmp / "model-registry-v2.json").write_text(
            json.dumps(
                {
                    "models": {
                        mid: {
                            "id": mid,
                            "name": mid,
                            "variants": [
                                {"provider": "opencode", "model": mid, "free": True}
                            ],
                        }
                        for mid in self._IDS
                    }
                }
            ),
            encoding="utf-8",
        )
        m.DATA_DIR = tmp
        m.MODEL_REGISTRY_PATH = tmp / "model-registry-v2.json"
        m.MODEL_CONFIG_PATH = tmp / "model-config.json"
        m.ZEN_MODELS_PATH = tmp / "zen_models.json"
        m.GO_MODELS_PATH = tmp / "go_models.json"

    def tearDown(self):
        m._FALLBACK_CACHE = self._fallback
        m._BENCHMARK_CACHE = self._bench
        m.BENCHMARK_PATH = self._bench_path
        m.DATA_DIR = self._data_dir
        m.MODEL_REGISTRY_PATH = self._registry_path
        m.MODEL_CONFIG_PATH = self._config_path
        m.ZEN_MODELS_PATH = self._zen_path
        m.GO_MODELS_PATH = self._go_path

    def _overall_cell(self, model_id, livebench=None):
        table = m.generate_score_reference_table(
            livebench or {"models": {}}, [{"id": model_id}], []
        )
        row = next(ln for ln in table.splitlines() if f" {model_id} " in ln)
        # Columns: family | name | protocol | provider | score source | overall | ...
        return [cell.strip() for cell in row.split("|")][6]

    def _set_benchmark(self, model_id):
        import tempfile

        path = Path(tempfile.mkdtemp()) / "benchmark_scores.json"
        path.write_text(
            json.dumps(
                {"models": {model_id: {"scores": {"overall": 42.0}, "source": "benchmark"}}}
            )
        )
        m.BENCHMARK_PATH = path
        m._BENCHMARK_CACHE = None

    def test_missing(self):
        self.assertEqual(self._overall_cell("nobody-free"), "—")

    def test_fallback(self):
        m._FALLBACK_CACHE = {"fb-free": {"overall": 50.0}}
        self.assertEqual(self._overall_cell("fb-free"), "50.0")

    def test_livebench(self):
        cell = self._overall_cell(
            "lb-model", {"models": {"lb-model": {"overall": 90.0}}}
        )
        self.assertEqual(cell, "90.0")

    def test_benchmark(self):
        self._set_benchmark("bench-free")
        self.assertEqual(self._overall_cell("bench-free"), "42.0")


class ModelCapabilitiesTest(unittest.TestCase):
    def _dev(self):
        return {
            "opencode": {
                "models": {
                    "beam-free": {
                        "limit": {"context": 128000},
                        "modalities": {"input": ["text"], "output": ["text"]},
                    },
                },
            },
            "upstream": {
                "models": {
                    "beam-free": {
                        "limit": {"context": 64000},
                        "modalities": {"input": ["text", "image"], "output": ["text"]},
                    },
                    "kimi-k3": {
                        "limit": {"context": 262144},
                        "modalities": {"input": ["text"], "output": ["text"]},
                    },
                },
            },
        }

    def test_curated_wins_over_models_dev(self):
        cmap = m.build_capability_map(
            ["beam-free"],
            self._dev(),
            {"opencode/beam-free": {"context": 1, "modalities": ["text"]}},
        )
        self.assertEqual(cmap["beam-free"]["context"], 1)
        self.assertEqual(cmap["beam-free"]["source"], "curated")

    def test_bare_curated_key_matches_prefixed_lookup(self):
        cmap = m.build_capability_map(["opencode/beam-free"], self._dev(), {"beam-free": {"context": 7, "modalities": None}})
        self.assertEqual(cmap["opencode/beam-free"]["context"], 7)

    def test_models_dev_fills_gaps(self):
        cmap = m.build_capability_map(["kimi-k3", "ghost-x"], self._dev(), {})
        self.assertEqual(cmap["kimi-k3"]["context"], 262144)
        self.assertEqual(cmap["kimi-k3"]["modalities"], ["text"])
        self.assertTrue(cmap["kimi-k3"]["source"].startswith("models.dev:"))
        self.assertEqual(cmap["ghost-x"]["source"], "unknown")
        self.assertIsNone(cmap["ghost-x"]["context"])
        self.assertIsNone(cmap["ghost-x"]["modalities"])

    def test_no_registry_is_curated_only(self):
        cmap = m.build_capability_map(
            ["kimi-k3"], None, {"kimi-k3": {"context": 5, "modalities": ["text"]}}
        )
        self.assertEqual(cmap["kimi-k3"]["context"], 5)
        cmap = m.build_capability_map(["kimi-k3"], None, {})
        self.assertEqual(cmap["kimi-k3"]["source"], "unknown")

    def test_rank_rows_carry_capabilities(self):
        lb = {"models": {"a": {"overall": 90.0}}}
        ranked = m._rank_models_for_config(
            ["a"], lb, "overall", None, (0.5, 0.5), engine="opencode",
            capabilities={"a": {"context": 200000, "modalities": ["text", "image"], "source": "curated"}},
        )
        self.assertEqual(ranked[0]["context"], 200000)
        self.assertEqual(ranked[0]["modalities"], ["text", "image"])

    def test_rank_rows_legacy_shape_without_capabilities(self):
        lb = {"models": {"a": {"overall": 90.0}}}
        ranked = m._rank_models_for_config(
            ["a"], lb, "overall", None, (0.5, 0.5), engine="opencode"
        )
        self.assertNotIn("context", ranked[0])
        self.assertNotIn("modalities", ranked[0])

    def test_coverage_lists_missing_capabilities(self):
        issues = m.detect_coverage_issues(
            [{"id": "ghost-free"}], [{"id": "paid-x"}], {"models": {}},
            None, {"paid-x": {"context": 1, "modalities": ["text"], "source": "curated"}},
        )
        missing = {i["model"] for i in issues["missing_capabilities"]}
        self.assertIn("ghost-free", missing)
        self.assertNotIn("paid-x", missing)


class ModelRoutabilityTest(unittest.TestCase):
    def test_rank_skips_unroutable_models(self):
        lb = {"models": {
            "ok-chat": {"overall": 90.0},
            "jev-1.13-free": {"overall": 99.0},
            "omen-alpha": {"overall": 99.0},
            "qwen3.7-max": {"overall": 80.0},
            "claude-haiku-5-5": {"overall": 70.0},
        }}
        lookup = {m: {"input": 1.0, "output": 1.0} for m in lb["models"]}
        ranked = m._rank_models_for_config(
            list(lb["models"]), lb, "overall", lookup, (0.5, 0.5),
            engine="opencode",
            routable={"ok-chat", "qwen3.7-max", "claude-haiku-5-5"},
        )
        ids = [r["model"] for r in ranked]
        self.assertIn("opencode/ok-chat", ids)
        # qwen3.7-max has no config endpoint entry but is FALLBACK-covered
        self.assertIn("opencode/qwen3.7-max", ids)
        self.assertIn("opencode/claude-haiku-5-5", ids)
        self.assertNotIn("opencode/jev-1.13-free", ids)
        self.assertNotIn("opencode/omen-alpha", ids)

    def test_endpoint_resolution_mirrors_plugin(self):
        self.assertEqual(
            m.resolve_endpoint_token("qwen3.7-max", {}), "messages"
        )  # fallback table
        self.assertEqual(
            m.resolve_endpoint_token("claude-haiku-5-5", {}), "messages"
        )  # claude- rule
        self.assertEqual(
            m.resolve_endpoint_token("gpt-5.6-luna", {"gpt-5.6-luna": "chat"}),
            "chat",
        )  # config map wins
        self.assertIsNone(m.resolve_endpoint_token("omen-alpha", {}))
        self.assertEqual(m.resolve_endpoint_token("jev-1.13-free", {}), "systemone")

    def test_fallback_table_matches_plugin(self):
        src = (ROOT / "plugin" / "src" / "shared" / "select.js").read_text()
        block = re.search(r"const FALLBACK_ENDPOINTS = \{(.*?)\};", src, re.DOTALL)
        self.assertIsNotNone(block, "plugin FALLBACK_ENDPOINTS not found")
        js_map = dict(re.findall(r"'([^']+)': '([^']+)'", block.group(1)))
        self.assertEqual(js_map, m.FALLBACK_ENDPOINTS)


class ModelConfigIdResolutionTest(unittest.TestCase):
    """Every published task id must resolve in the run's catalog/registry."""

    def setUp(self):
        self._saved = m._FALLBACK_CACHE
        m._FALLBACK_CACHE = {}

    def tearDown(self):
        m._FALLBACK_CACHE = self._saved

    def _generate(self, tmp, free, go, livebench, catalog, task_types):
        registry = m.build_model_registry(catalog, livebench)
        v1_path = Path(tmp) / "model-config.json"
        with patch.object(m, "MODEL_CONFIG_PATH", v1_path):
            m.generate_model_config(
                free, go, livebench, task_types, 5, {x["id"] for x in go},
                catalog=catalog, registry=registry,
            )
            return (
                json.loads(v1_path.read_text()),
                registry,
            )

    def test_every_emitted_id_resolves_in_passed_inventory(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            catalog = {"models": [
                {"provider": "opencode", "id": "zz-inv-free", "canonical": "zz-inv",
                 "class": "free", "blended_cost": 0},
            ]}
            livebench = {"models": {
                "zz-inv-free": {"overall": 90.0},
                "zz-ghost-free": {"overall": 95.0},  # scored, absent from catalog
            }}
            v1, registry = self._generate(
                tmp,
                [
                    {"id": "zz-inv-free",
                     "endpoint": "https://opencode.ai/inference/openai/v1/chat/completions"},
                    {"id": "zz-ghost-free"},
                ],
                [], livebench, catalog,
                [{"name": "code", "priority": "overall"}],
            )
            refs, canonical = m._resolvable_model_sets(m.catalog_index(catalog), registry)

            def allowed(model):
                self.assertTrue(m._model_resolves(model, refs, canonical), model)

            for entry in v1["task-types"].values():
                for key in ("go", "free"):
                    if entry[key]:
                        allowed(entry[key])
                for key in ("go_ranked", "free_ranked", "ranked"):
                    for row in entry[key]:
                        allowed(row["model"])
            dumped = json.dumps(v1["task-types"])
            self.assertNotIn("zz-ghost", dumped)
            self.assertIn("zz-inv", dumped)

    def test_hardcoded_defaults_are_never_published(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            catalog = {"models": [
                {"provider": "opencode", "id": "nemotron-3-ultra-free",
                 "canonical": "nemotron-3-ultra", "class": "free", "blended_cost": 0},
                {"provider": "opencode-go", "id": "deepseek-v4-pro",
                 "canonical": "deepseek-v4-pro", "class": "go-plan", "blended_cost": 1},
            ]}
            v1, _ = self._generate(
                tmp,
                [{"id": "zz-unscored-free"}], [{"id": "zz-unscored-go"}],
                {"models": {}}, catalog, [{"name": "review"}],
            )
            self.assertNotIn("review", v1["task-types"])
            dumped = json.dumps(v1["task-types"])
            self.assertNotIn("nemotron-3-ultra-free", dumped)
            self.assertNotIn("deepseek-v4-pro", dumped)

    def test_unroutable_fallback_is_not_published(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            free = [{"id": "zz-ghost",
                     "endpoint": "https://opencode.ai/inference/openai/v1/chat/completions"}]
            livebench = {"models": {"zz-ghost": {"overall": 91.0}}}
            v1, _ = self._generate(
                tmp, free, [], livebench, {"models": []},
                [{"name": "code", "priority": "overall"}],
            )
            self.assertNotIn("code", v1["task-types"])
            self.assertNotIn("zz-ghost", json.dumps(v1["task-types"]))


class MalformedPayloadTest(unittest.TestCase):
    """Shape guards: bad upstream JSON degrades to empty, never crashes."""

    class _FakeResp:
        def __init__(self, body: bytes):
            self._body = body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return self._body

    def test_fetch_json_rejects_non_object_payload(self):
        with patch.object(m, "urlopen", return_value=self._FakeResp(b'["a", "b"]')):
            self.assertIsNone(m.fetch_json("http://x"))
        with patch.object(m, "urlopen", return_value=self._FakeResp(b'"just a string"')):
            self.assertIsNone(m.fetch_json("http://x"))

    def test_fetch_json_accepts_object_payload(self):
        with patch.object(m, "urlopen", return_value=self._FakeResp(b'{"data": []}')):
            self.assertEqual(m.fetch_json("http://x"), {"data": []})

    def _run_fetch(self, zen_payload, go_payload):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            zen_path = Path(tmp) / "zen.json"
            go_path = Path(tmp) / "go.json"
            with (
                patch.object(m, "fetch_json", side_effect=[zen_payload, go_payload]),
                patch.object(m, "fetch_zen_pricing", return_value=None),
                patch.object(m, "load_json", return_value={}),
                patch.object(m, "ZEN_MODELS_PATH", zen_path),
                patch.object(m, "GO_MODELS_PATH", go_path),
            ):
                return m.fetch_opencode_models()

    def test_fetch_opencode_models_skips_malformed_rows(self):
        zen = {
            "data": [
                {"id": "good-free"},
                "not-a-row",
                {"name": "missing-id"},
                {"id": ""},
                {"id": "   "},
                {"id": 42},
                {"id": "also-good-free"},
            ]
        }
        go = {"data": "not-a-list"}
        free_models, go_models = self._run_fetch(zen, go)
        self.assertEqual([mrow["id"] for mrow in free_models], ["good-free", "also-good-free"])
        self.assertEqual(go_models, [])

    def test_fetch_opencode_models_rejects_non_list_data(self):
        free_models, go_models = self._run_fetch({"data": {"oops": True}}, {"data": [1, 2]})
        self.assertEqual(free_models, [])
        self.assertEqual(go_models, [])

    def test_fetch_opencode_models_rejects_non_dict_payload(self):
        # The sim driver hands fetch_json's result straight through, so a
        # raw list/string payload must degrade here too, not crash on .get.
        free_models, go_models = self._run_fetch(["not", "an", "object"], "also wrong")
        self.assertEqual(free_models, [])
        self.assertEqual(go_models, [])


if __name__ == "__main__":
    unittest.main()
