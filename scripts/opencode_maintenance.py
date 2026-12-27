#!/usr/bin/env python3
"""
OpenCode Maintenance Script
- Fetches OpenCode model catalogs (Zen free + Go paid)
- Fetches LiveBench leaderboard data (newest snapshot from livebench.ai,
  merged with models from older snapshots; snapshot dates are discovered
  from the official LiveBench/livebench.github.io repo)
- Scores and recommends optimal models per task type
- Rewrites the central data/model-config.json consumed by the select-model
  action (models are resolved dynamically at workflow runtime, so no
  per-workflow audit is needed)
- Updates README.md with recommendation tables
"""

import csv
import io
import json
import os
import re
from urllib.parse import urlsplit
from html.parser import HTMLParser
from datetime import datetime, timedelta, UTC
from pathlib import Path
from typing import Any, override
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import yaml
from collections.abc import Callable

# --- Paths ---
ROOT = Path(__file__).parent.parent
CONFIG_DIR = ROOT / "config"
DATA_DIR = ROOT / "data"
README_PATH = ROOT / "README.md"
# Generated reference tables live in their own files; README keeps a short
# description plus links (design D6).
DOCS_DIR = ROOT / "docs"
MODELS_DOC_PATH = DOCS_DIR / "models.md"
PROVIDERS_DOC_PATH = DOCS_DIR / "providers.md"

TASK_TYPES_PATH = CONFIG_DIR / "task-types.yaml"
MODEL_SCORES_PATH = CONFIG_DIR / "model-scores.yaml"
# Provider classes + console inventory policy for the key-agnostic
# provider inventory (published as registry variants).
PROVIDERS_CONFIG_PATH = CONFIG_DIR / "providers.yaml"
# Curated per-model capabilities (context window + input modalities):
# wins over the models.dev lookup for the ids listed here.
MODEL_CAPABILITIES_PATH = CONFIG_DIR / "model-capabilities.yaml"

# Data files
ZEN_MODELS_PATH = DATA_DIR / "zen_models.json"
GO_MODELS_PATH = DATA_DIR / "go_models.json"
LIVEBENCH_PATH = DATA_DIR / "livebench.json"
AUDIT_RESULTS_PATH = DATA_DIR / "audit_results.json"
BENCHMARK_PATH = DATA_DIR / "benchmark_scores.json"
COVERAGE_ISSUES_PATH = DATA_DIR / "coverage_issues.json"
# Central model config consumed by downstream workflows at startup
# (see github-action/action.yml + github-action/src/index.js). This IS the actual configuration: each
# maintenance run recomputes it and the workflow commits it directly, so the
# newly computed models immediately become the selection target.
MODEL_CONFIG_PATH = DATA_DIR / "model-config.json"
# Provider-model v2 registry: the sole published inventory — one entry per
# canonical model with its free/non-free provider variants and costs.
# Readers flatten it into catalog rows (core/catalog.js) or resolve
# variants from it directly (core/registry.js); availability is resolved
# by each consumer with its own token. The v1 task table and the v2 task
# view both live in MODEL_CONFIG_PATH (v2 is derived from `ranked`).
MODEL_REGISTRY_PATH = DATA_DIR / "model-registry-v2.json"
# v2 data schema version published in data/model-registry-v2.json.
MODEL_SCHEMA_VERSION = 2
# Valid reasoning-effort values published as `task-types.<name>.think`
# (mirrored by plugin/src/shared/select.js `normalizeThink`).
_THINK_LEVELS = ("default", "minimal", "low", "medium", "high", "xhigh")
# Virtual router/meta models (catalog or partner rows) that are not real
# answerers: never rank, score or benchmark them; document them separately.
META_MODELS = frozenset({
    "free", "auto", "free-model-router",
    "openrouter/free", "orcarouter/free", "orcarouter/auto",
})
_META_BASE_NAMES = frozenset({"free", "auto", "free-model-router"})
# Task types with a dedicated auto-* virtual anchor (plugin/src/v2.js::taskTypeForVirtualId).
TASK_TO_AUTO_ANCHOR = {
    "small-model": "auto-small",
    "tts": "auto-tts",
    "speech": "auto-speech",
    "embedding": "auto-embedding",
    "music": "auto-music",
    "decision": "auto-decision",
    "router": "auto-router",
    "tool-call": "auto-tool-call",
    "image": "auto-image",
    "video": "auto-video",
    "transcription": "auto-transcription",
}
SCORE_SOURCE_ICONS = {
    "livebench-v2": "\u2705 v2",
    "livebench": "\u2705 v1",
    "fallback": "\U0001f4cb fallback",
    "benchmark": "\U0001f9ea benchmark",
    "missing": "\u274c missing",
}

# --- Constants ---
ZEN_URL = "https://opencode.ai/zen/v1/models"
GO_URL = "https://opencode.ai/zen/go/v1/models"
# Zen docs pricing page: the #pricing anchor is client-side, so the page is
# fetched for its endpoint table and as a price gap-filler (native API cost
# wins). The docs also list models published as "Free" that do NOT carry the
# `-free` suffix (e.g. `big-pickle`); those must be treated as usable free
# models.
ZEN_PRICING_URL = "https://opencode.ai/docs/it/zen#pricing"
# Go docs page: same table shape plus a trailing "Usage" column. Still read
# for endpoints and as a gap-filler, but the Go model-list API is the price
# and monthly-limit source of truth.
GO_PRICING_URL = "https://opencode.ai/docs/go"
# The model-list JSON APIs are the authoritative price + limit source. The
# docs pages are still read for the endpoint table (wire protocol) and as a
# gap-filler when a native price is missing.
PRICING_SOURCE = f"{ZEN_URL} + {GO_URL} (native cost.text); {ZEN_PRICING_URL} / {GO_PRICING_URL} (gap-fill)"
# models.dev registry: per-model context window (`limit.context`) and input
# modalities (`modalities.input`). Fills capability gaps the curated table
# does not cover; fail-soft (curated-only) when unreachable.
MODELS_DEV_URL = "https://models.dev/api.json"
# OpenCode Console model list API. This is the provider inventory source:
# it returns every provider and model the caller can use, including connected
# providers, in the same shape OpenCode itself consumes. The GitHub OIDC
# token exchanged by the maintenance workflow authenticates here even when
# Console MCP rejects it with 403, and it needs no long-lived API key.
CONSOLE_MODELS_API_URL = "https://opencode.ai/console/api/v1/models"
# Legacy MCP endpoint kept for the ConsoleClient helper (and its tests).
CONSOLE_MCP_URL = "https://opencode.ai/console/mcp"
LIVEBENCH_BASE = "https://livebench.ai"
# LiveBench/LiveBench changelog is a secondary date hint (lags the live site)
LIVEBENCH_CHANGELOG_URL = (
    "https://raw.githubusercontent.com/LiveBench/LiveBench/main/changelog.md"
)
# The live site (livebench.ai) is GitHub Pages from LiveBench/livebench.github.io;
# its git tree is the authoritative, machine-readable list of published snapshots.
LIVEBENCH_GITHUB_IO_TREE_URL = (
    "https://api.github.com/repos/LiveBench/livebench.github.io/git/trees/main?recursive=1"
)
# Mirror host for the same CSVs (used if livebench.ai is unreachable)
LIVEBENCH_GITHUB_IO_RAW_BASE = (
    "https://raw.githubusercontent.com/LiveBench/livebench.github.io/main/public"
)

# LiveBench 2.0 data: served from livebench.ai/data/<release>/table.csv
# Release IDs are YYYYMMDD (no underscores). The release list is hardcoded
# in the site's JS bundle as an array of YYYYMMDD strings.
LIVEBENCH_V2_DATA_BASE = "https://livebench.ai/data"

# Console-connected partner providers reach their models through the same
# OpenAI-compatible inference surface as Zen, on a per-provider custom route:
# ``https://opencode.ai/inference/custom/<conn_id>``. The Console model entry
# publishes it under ``api.<protocol>.base_url`` (captured by
# ``fetch_console_inventory``); the conn-id route is only the fallback when a
# provider entry carries no api block (e.g. Google partner rows).
CUSTOM_INFERENCE_BASE = "https://opencode.ai/inference/custom"
CUSTOM_ENDPOINT_MARKER = "/inference/custom/"

# v2 subscore aliases: when a v1 subscore is requested for a v2 model,
# look up the v2 equivalent. instruction_following has no v2 equivalent
# (returns None → falls back to static scores).
_V2_SUBSCORE_ALIASES = {
    "vision": "design",
}

FREE_FIRST_THRESHOLD_PCT = 5  # % within best paid to prefer free

# Default blended-cost weights (input-heavy 3:1) when the config omits them.
DEFAULT_COST_BLEND = (0.75, 0.25)

# Map LiveBench fine-grained task columns to subscore categories
LIVEBENCH_COLUMN_CATEGORIES = {
    "coding": [
        "code_completion",
        "code_generation",
        "javascript",
        "python",
        "typescript",
    ],
    "reasoning": [
        "AMPS_Hard",
        "math_comp",
        "olympiad",
        "integrals_with_game",
        "simplify",
        "logic_with_navigation",
        "consecutive_events",
        "zebra_puzzle",
        "theory_of_mind",
        "connections",
        "spatial",
    ],
    "vision": [
        "plot_unscrambling",
    ],
    "instruction_following": [
        "paraphrase",
        "summarize",
        "story_generation",
        "typos",
        "tablejoin",
        "tablereformat",
    ],
}

# Static fallback scores cache (loaded from config/model-scores.yaml)
_FALLBACK_CACHE: dict[str, Any] | None = None


def _get_fallback_scores() -> dict[str, dict[str, float]]:
    """Load static fallback scores for models not on LiveBench.
    Returns a normalized lookup: strips the '-free' suffix so
    that both "mimo-v2.5-free" and "mimo-v2.5" resolve correctly.
    If both foo-free and foo exist, foo-free values take priority."""
    global _FALLBACK_CACHE
    if _FALLBACK_CACHE is not None:
        return _FALLBACK_CACHE
    path = CONFIG_DIR / "model-scores.yaml"
    if path.exists():
        data = load_yaml(path)
        raw = data.get("model_scores") or {}
    else:
        raw = {}
    _FALLBACK_CACHE = {}
    SFX = "-free"
    for name, scores in raw.items():
        norm = name.strip().lower()
        if norm.endswith(SFX):
            wf = norm[: -len(SFX)]
            _FALLBACK_CACHE[norm] = scores
            if wf not in _FALLBACK_CACHE:
                _FALLBACK_CACHE[wf] = scores
        else:
            _FALLBACK_CACHE[norm] = scores
            nsfx = norm + SFX
            if nsfx not in _FALLBACK_CACHE:
                _FALLBACK_CACHE[nsfx] = scores
    return _FALLBACK_CACHE


# Static fallback scores cache (loaded from config/model-scores.yaml)
_BENCHMARK_CACHE: dict[str, Any] | None = None


def _get_benchmark_scores() -> dict[str, Any]:
    """Load the backup benchmark cache ( Pass/Fail-derived estimates)."""
    global _BENCHMARK_CACHE
    if _BENCHMARK_CACHE is not None:
        return _BENCHMARK_CACHE
    if BENCHMARK_PATH.exists():
        try:
            data = load_json(BENCHMARK_PATH)
            if isinstance(data, dict):
                _BENCHMARK_CACHE = data
                return _BENCHMARK_CACHE
        except (OSError, json.JSONDecodeError):
            pass
    _BENCHMARK_CACHE = {}
    return _BENCHMARK_CACHE


def format_model_with_score(
    model_id: str | None,
    score: float | None,
    *,
    score_suffix: str = "",
    cost: str | None = None,
    url: str | None = None,
) -> str:
    """Format a model cell as "Model (score[, cost])".

    If score_suffix is provided (e.g. "+15%"), it's appended after the score.
    If cost is provided (e.g. "$0.14/$0.28" or "Free"), it's appended after the
    score as a second comma-separated item. When url is known, the model id
    links directly to its description page.
    """
    if not model_id:
        return "\u2014"
    label = f"[{model_id}]({url})" if url else f"`{model_id}`"
    if score is None:
        return label + (f" ({cost})" if cost else "")
    parts = f"{score}{score_suffix}"
    if cost:
        parts += f", {cost}"
    return f"{label} ({parts})"


def _add_model_prefix(
    model_id: str,
    go_ids: set[str] | None = None,
    engine: str | None = None,
) -> str:
    """Add the engine prefix to a model ID for display.

    Args:
        model_id: The raw model ID (e.g. "kimi-k3").
        go_ids: Set of Go model IDs for auto-detection.
        engine: Explicit engine prefix ("opencode" or "opencode-go").
                If None, auto-detect based on model tier.

    Auto-detection rules:
        - Free models (ending in -free) get `opencode/` prefix.
        - Go (paid) models get `opencode-go/` prefix.
        - Zen-only paid models get `opencode/` prefix.
    If the model already has a prefix, return as-is.
    """
    if not model_id:
        return model_id
    if "/" in model_id:
        return model_id  # already has a prefix
    if engine:
        return f"{engine}/{model_id}"
    if model_id.endswith("-free"):
        return f"opencode/{model_id}"
    if go_ids and model_id in go_ids:
        return f"opencode-go/{model_id}"
    return f"opencode/{model_id}"


# --- Utils ---
def fetch_json(
    url: str, timeout: int = 15, headers: dict[str, str] | None = None
) -> dict[str, Any] | None:
    """Fetch JSON from URL with timeout and optional extra headers.

    Only object payloads are accepted: every caller reads keys off the
    result, so a list/string/number payload is treated as a failed fetch
    instead of crashing the run later with an AttributeError.
    """
    try:
        req_headers = {"User-Agent": "opencode-maintenance/1.0"}
        req_headers.update(headers or {})
        req = Request(url, headers=req_headers)
        with urlopen(req, timeout=timeout) as resp:
            data = json.load(resp)
    except (URLError, HTTPError, json.JSONDecodeError, TimeoutError) as e:
        print(f"  x Failed to fetch {url}: {e}")
        return None
    if not isinstance(data, dict):
        print(f"  x Unexpected JSON shape from {url}: got {type(data).__name__}, want object")
        return None
    return data


def fetch_text(url: str, timeout: int = 15) -> str | None:
    """Fetch text from URL with timeout."""
    try:
        req = Request(url, headers={"User-Agent": "opencode-maintenance/1.0"})
        with urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8")
    except (URLError, HTTPError, TimeoutError) as e:
        print(f"  x Failed to fetch {url}: {e}")
        return None


def fetch_livebench_csv(date_str: str) -> str | None:
    """Try to fetch LiveBench CSV for a specific date.

    Tries livebench.ai first, then falls back to the raw CSV in the
    LiveBench/livebench.github.io repo (the site's GitHub Pages source).
    """
    text = fetch_text(f"{LIVEBENCH_BASE}/table_{date_str}.csv")
    if text:
        return text
    return fetch_text(f"{LIVEBENCH_GITHUB_IO_RAW_BASE}/table_{date_str}.csv")


def _to_float(v: Any) -> float | None:
    try:
        return float(v) if v is not None and v != "" else None
    except (ValueError, TypeError):
        return None


def parse_livebench_csv(csv_text: str) -> dict[str, dict[str, float]]:
    """Parse LiveBench CSV into model_name -> {overall, coding, reasoning, vision, instruction_following}.

    LiveBench CSV columns are fine-grained per-task scores (e.g. `code_completion`,
    `python`, `math_comp`). We aggregate them into subscore categories using
    `LIVEBENCH_COLUMN_CATEGORIES`.
    """
    result = {}
    try:
        reader = csv.DictReader(io.StringIO(csv_text))
        # Normalise column names to lowercase for lookup
        for row in reader:
            row_lc = {k.lower(): v for k, v in row.items() if k}
            model = row_lc.get("model") or row_lc.get("name")
            if not model:
                continue

            subscores = {}
            all_values = []
            for category, cols in LIVEBENCH_COLUMN_CATEGORIES.items():
                vals = []
                for col in cols:
                    v = _to_float(row_lc.get(col.lower()))
                    if v is not None:
                        vals.append(v)
                if vals:
                    subscores[category] = round(sum(vals) / len(vals), 1)
                    all_values.extend(vals)

            # Overall = mean of all numeric task scores (excluding model column)
            if all_values:
                subscores["overall"] = round(sum(all_values) / len(all_values), 1)
                result[model] = subscores
    except (csv.Error, KeyError, ValueError, TypeError) as e:
        print(f"  x CSV parse error: {e}")
    return result


# v2 suite columns (order matters for overall computation)
_V2_SUITE_COLUMNS = (
    "long_agentic",
    "reasoning",
    "coding",
    "browser",
    "data_analysis",
    "research",
    "design",
)


def parse_livebench_v2_csv(csv_text: str) -> dict[str, dict[str, float]]:
    """Parse LiveBench v2 CSV into model_name -> {suite scores..., overall}.

    v2 CSV columns: model, long_agentic, reasoning, coding, browser,
    data_analysis, research, design.  No 'overall' column — computed as
    the mean of all 7 suite scores.
    """
    result: dict[str, dict[str, float]] = {}
    try:
        reader = csv.DictReader(io.StringIO(csv_text))
        for row in reader:
            row_lc = {k.lower().strip(): v for k, v in row.items() if k}
            model = row_lc.get("model") or row_lc.get("name")
            if not model:
                continue
            subscores: dict[str, float] = {}
            all_values: list[float] = []
            for col in _V2_SUITE_COLUMNS:
                v = _to_float(row_lc.get(col))
                if v is not None:
                    subscores[col] = v
                    all_values.append(v)
            if all_values:
                subscores["overall"] = round(sum(all_values) / len(all_values), 1)
                result[model] = subscores
    except (csv.Error, KeyError, ValueError, TypeError) as e:
        print(f"  x v2 CSV parse error: {e}")
    return result


def _discover_v2_releases() -> list[str]:
    """Discover LiveBench v2 releases from the site's JS bundle.

    The bundle hardcodes the release list as ``_e=["20261014"]`` (YYYYMMDD
    format, no underscores).  Returns release IDs newest first (the bundle
    already lists them in chronological order, oldest first, so we reverse).
    """
    html = fetch_text(f"{LIVEBENCH_BASE}/")
    if not html:
        return []
    m = re.search(r'src="\.(/static/js/main\.[a-f0-9]+\.js)"', html)
    if not m:
        print("  x Could not find LiveBench JS bundle URL")
        return []
    js = fetch_text(f"{LIVEBENCH_BASE}{m.group(1)}")
    if not js:
        return []
    # The minified bundle's variable name changes between releases (for
    # example, `_e` became `Yt`), so match the date array rather than a
    # particular generated identifier. An empty array is valid but means no
    # releases are published.
    m = re.search(r'\[((?:"\d{8}",?\s*)+)\]', js)
    if not m:
        return []
    ids = re.findall(r'"(\d{8})"', m.group(1))
    return list(reversed(ids))  # newest first


def load_yaml(path: Path) -> dict[str, Any]:
    with open(path) as f:
        return yaml.safe_load(f) or {}


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=2)


def load_json(path: Path) -> Any:
    with open(path) as f:
        return json.load(f)


# --- Zen Pricing ---


class _HtmlTableParser(HTMLParser):
    """Extract all <table> elements from an HTML page as rows of cell strings."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[str]]] = []
        self._table: list[list[str]] | None = None
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    @override
    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "table":
            self._table = []
        elif tag == "tr" and self._table is not None:
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []

    @override
    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th") and self._cell is not None:
            if self._row is not None:
                self._row.append(" ".join("".join(self._cell).split()))
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._table is not None:
                self._table.append(self._row)
            self._row = None
        elif tag == "table" and self._table is not None:
            self.tables.append(self._table)
            self._table = None

    @override
    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._cell.append(data)


def _parse_price_cell(cell: str) -> str | None:
    """Normalise a pricing cell: '-'/empty cells become None, everything else
    keeps the published string value (e.g. "Free" or "$0.30")."""
    value = cell.strip()
    if not value or value == "-":
        return None
    return value


def _pricing_display_to_id(display: str, name_to_id: dict[str, str]) -> str | None:
    """Map a pricing-table display name to a Zen model ID.

    Per-context ranges in parentheses (e.g. "GPT 5.6 Sol (≤ 272K tokens)") are
    stripped first, then the name is looked up in the endpoint table (which has
    an explicit Model ID column). As a fallback the name is slugified
    (lowercase, spaces -> hyphens, dots kept).
    """
    name = re.sub(r"\s*\([^)]*\)", "", display).strip()
    if name in name_to_id:
        return name_to_id[name]
    slug = re.sub(r"[^a-z0-9.]+", "-", name.lower()).strip("-")
    return slug or None


def _parse_pricing_html(
    html: str,
) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Parse endpoint + pricing tables from a docs page.

    Returns ``(pricing, endpoints)`` where ``pricing`` is
    ``{model_id: {input, output, cached_read, cached_write, ...}}`` and
    ``endpoints`` is ``{model_id: endpoint_url}`` taken from the endpoint
    table's "Endpoint" column (the per-model wire protocol path).
    """
    parser = _HtmlTableParser()
    parser.feed(html)
    tables = parser.tables

    # Build display-name -> model-id map from the endpoint table (has a
    # "Model ID" column with the explicit id for every model display name),
    # and capture the Endpoint column alongside it.
    name_to_id: dict[str, str] = {}
    endpoints: dict[str, str] = {}
    for table in tables:
        if not table:
            continue
        header = [c.lower() for c in table[0]]
        if "model id" in header:
            idx = header.index("model id")
            ep_idx = header.index("endpoint") if "endpoint" in header else None
            for row in table[1:]:
                if len(row) > idx and row[0]:
                    name_to_id[row[0]] = row[idx]
                    if ep_idx is not None and len(row) > ep_idx and row[ep_idx]:
                        endpoints[row[idx]] = row[ep_idx].strip()
            break

    # Locate the pricing table via its price-ish header columns.
    pricing_table = None
    pricing_header: list[str] = []
    for table in tables:
        if not table:
            continue
        header = [c.lower() for c in table[0]]
        if any(h in header for h in ("input", "output")) or any(
            "cached" in h for h in header
        ):
            pricing_table = table
            pricing_header = header
            break
    if not pricing_table:
        print("  x pricing: pricing table not found on the docs page")
        return {}, endpoints

    def _col(*names: str) -> int | None:
        for n in names:
            if n in pricing_header:
                return pricing_header.index(n)
        return None

    idx_in, idx_out = _col("input"), _col("output")
    idx_cr = _col("cached read", "cached")
    idx_cw = _col("cached write")

    def _cell(row: list[str], idx: int | None) -> str | None:
        if idx is None or idx >= len(row):
            return None
        return _parse_price_cell(row[idx])

    pricing: dict[str, dict[str, Any]] = {}
    for row in pricing_table[1:]:
        if not row or not row[0].strip():
            continue
        model_id = _pricing_display_to_id(row[0], name_to_id)
        if not model_id:
            continue
        entry: dict[str, Any] = {
            "input": _cell(row, idx_in if idx_in is not None else 1),
            "output": _cell(row, idx_out if idx_out is not None else 2),
            "cached_read": _cell(row, idx_cr),
            "cached_write": _cell(row, idx_cw),
        }
        if model_id not in pricing:
            entry["free"] = entry["input"] == "Free" or entry["output"] == "Free"
            pricing[model_id] = entry
        range_m = re.search(r"\(([^)]*)\)", row[0])
        if range_m:
            tier = {"range": range_m.group(1).strip(), **entry}
            pricing[model_id].setdefault("tiers", []).append(tier)

    return pricing, endpoints


def fetch_zen_pricing() -> tuple[dict[str, dict[str, Any]], dict[str, str]] | None:
    """Fetch Zen model prices + endpoints from the docs pricing page.

    Returns ``(pricing, endpoints)`` where pricing is
    {model_id: {"input": ..., "output": ..., "cached_read": ...,
    "cached_write": ..., "free": bool, "tiers": [...]}} and endpoints is
    {model_id: endpoint_url}. Price cells keep the published string value
    ("Free" or "$0.30"); "-"/empty cells become None. Models with
    per-context-range prices (e.g. GPT 5.6 Sol) get the default (first)
    tier at the top level plus every tier under "tiers". Returns None if
    the page could not be fetched.
    """
    page_url = ZEN_PRICING_URL.split("#", 1)[0]
    html = fetch_text(page_url)
    if not html:
        print(f"  x Failed to fetch Zen pricing page {page_url}")
        return None

    return _parse_pricing_html(html)


def fetch_go_pricing() -> tuple[dict[str, dict[str, Any]], dict[str, str]] | None:
    """Fetch Go-tier model prices + endpoints from the Go docs page.

    Same shape as `fetch_zen_pricing`. Covers Go-only ids (e.g.
    `muse-spark-1.3-contributor` at $0.10/$0.20) that have no Zen pricing
    row. Returns None if the page could not be fetched.
    """
    page_url = GO_PRICING_URL.split("#", 1)[0]
    html = fetch_text(page_url)
    if not html:
        print(f"  x Failed to fetch Go pricing page {page_url}")
        return None

    return _parse_pricing_html(html)


# --- Model Capabilities (context window + input modalities) ---
# Rows in data/model-config.json carry `context` (tokens, int) and
# `modalities` (input list) so the OpenChamber Models tab can show them.
# Lookup order per bare model id: curated config/model-capabilities.yaml
# first (full "provider/id" key, bare id fallback), then models.dev —
# same-provider (opencode/opencode-go) exact match preferred, then any
# other provider's normalized exact match. Unknown stays None.


def _norm_model_key(name: str) -> str:
    """Normalize a model id for cross-registry matching."""
    return re.sub(r"[^a-z0-9]", "", name.lower())


def fetch_models_dev() -> dict[str, Any] | None:
    """Fetch the models.dev registry ({provider: {models: {...}}}).

    Fail-soft: None keeps the curated table as the only source.
    """
    print("-> Fetching models.dev registry...")
    data = fetch_json(MODELS_DEV_URL, timeout=30)
    if not data:
        print("  w models.dev unreachable: capabilities fall back to curated-only")
        return None
    print(f"  v models.dev: {len(data)} providers")
    return data


def load_curated_capabilities() -> dict[str, dict[str, Any]]:
    """Load config/model-capabilities.yaml ({full-or-bare-id: {...}})."""
    raw = load_yaml(MODEL_CAPABILITIES_PATH)
    caps = raw.get("capabilities") if isinstance(raw, dict) else None
    if not isinstance(caps, dict):
        caps = {}
    out: dict[str, dict[str, Any]] = {}
    for key, val in caps.items():
        if not isinstance(key, str) or not isinstance(val, dict):
            continue
        context = val.get("context")
        modalities = val.get("modalities")
        model_types = val.get("model_types")
        out[key] = {
            "context": context if isinstance(context, int) and context > 0 else None,
            "modalities": [str(m).lower() for m in modalities]
            if isinstance(modalities, list)
            else None,
            "model_types": [str(m) for m in model_types]
            if isinstance(model_types, list)
            else None,
        }
    # Optional top-level override map (same shape) for convenience.
    top = raw.get("model_types") if isinstance(raw, dict) else None
    if isinstance(top, dict):
        for key, val in top.items():
            if not isinstance(key, str):
                continue
            types = val if isinstance(val, list) else (val.get("model_types") if isinstance(val, dict) else None)
            if not isinstance(types, list):
                continue
            entry = out.setdefault(key, {"context": None, "modalities": None, "model_types": None})
            entry["model_types"] = [str(m) for m in types]
    return out


_MODEL_TYPE_VOCAB = {
    "text", "embedding", "decision", "tts", "speech", "image", "video",
    "transcription", "vision", "reasoning", "tool-call", "router", "music",
}

# Console/model provider `type` values are coarse-grained and do not line up
# 1:1 with our model-type taxonomy. Map the few aliases we care about:
#   * "speech" (a text-to-speech style model in upstream metadata) -> "tts"
#   * "realtime" (a realtime/voice model) -> "speech"
_TYPE_MAP = {
    "chat": "text",
    "embedding": "embedding",
    "decision": "decision",
    "speech": "tts",
    "realtime": "speech",
    "image": "image",
    "video": "video",
    "transcription": "transcription",
}


# Model id/name tokens that identify decision-only models even when the
# source metadata omits model_kind/model_types. Narrow on purpose: a false
# positive would wrongly route a chat model to the decisions endpoint.
_DECISION_NAME_RE = re.compile(
    r"(^|[^a-z0-9])(decision|decider|drex)([^a-z0-9]|$)", re.IGNORECASE
)


def _looks_like_decision_model(model: dict[str, Any] | None = None) -> bool:
    if not isinstance(model, dict):
        return False
    hay = " ".join(
        str(model.get(k) or "") for k in ("id", "name", "model", "canonical_slug", "slug")
    )
    return bool(_DECISION_NAME_RE.search(hay))


def derive_model_types(
    model: dict[str, Any] | None = None,
    models_dev_entry: dict[str, Any] | None = None,
    curated_entry: dict[str, Any] | None = None,
) -> list[str]:
    """Derive the model-type taxonomy list for one model.

    Curated overrides win (only router/music/speech-tts disambiguation).
    """
    if isinstance(curated_entry, dict) and isinstance(curated_entry.get("model_types"), list):
        return [str(x) for x in curated_entry["model_types"] if str(x) in _MODEL_TYPE_VOCAB]

    types: set[str] = set()
    src_type = None
    if isinstance(model, dict):
        src_type = model.get("type")
    if not src_type and isinstance(models_dev_entry, dict):
        src_type = models_dev_entry.get("type")
    if isinstance(src_type, str):
        mapped = _TYPE_MAP.get(src_type.strip().lower())
        if mapped:
            types.add(mapped)

    # Some providers expose decision models without a decision type/kind in
    # metadata (e.g. NACE Drex). Detect from stable id/name tokens so protocol
    # routing does not default them to chat.
    if _looks_like_decision_model(model):
        types.add("decision")

    # modalities
    modalities_input = None
    if isinstance(model, dict):
        mods = model.get("modalities")
        if isinstance(mods, dict):
            modalities_input = mods.get("input")
        elif isinstance(mods, list):
            modalities_input = mods
    if modalities_input is None and isinstance(models_dev_entry, dict):
        mods = models_dev_entry.get("modalities")
        if isinstance(mods, dict):
            modalities_input = mods.get("input")
        elif isinstance(mods, list):
            modalities_input = mods
    if isinstance(modalities_input, list):
        for m in modalities_input:
            ml = str(m).lower()
            if ml.startswith("image"):
                types.add("vision")

    # capabilities / models.dev flags
    caps = None
    if isinstance(model, dict):
        caps = model.get("capabilities")
    reasoning_supported = False
    tools_supported = False
    if isinstance(caps, dict):
        r = caps.get("reasoning")
        if isinstance(r, dict) and r.get("supported") is True:
            reasoning_supported = True
        elif r is True:
            reasoning_supported = True
        t = caps.get("tools")
        if isinstance(t, dict) and t.get("supported") is True:
            tools_supported = True
        elif t is True:
            tools_supported = True
    if isinstance(models_dev_entry, dict):
        if models_dev_entry.get("reasoning") is True:
            reasoning_supported = True
        if models_dev_entry.get("tool_call") is True:
            tools_supported = True
    if reasoning_supported:
        types.add("reasoning")
    if tools_supported:
        types.add("tool-call")

    # audio output -> tts disambiguation hint already handled by type=speech;
    # also if output modalities contain audio, keep tts? Keep conservative.

    if not types:
        types.add("text")
    # Only keep known vocab
    types = {t for t in types if t in _MODEL_TYPE_VOCAB}
    if not types:
        types.add("text")
    return sorted(types)


def build_capability_map(
    model_ids: list[str],
    models_dev: dict[str, Any] | None,
    curated: dict[str, dict[str, Any]],
    local_models: list[dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Map bare model id -> {"context", "output", "monthly_usage", ...}.

    `model_ids` are bare Zen/Go ids (no provider prefix). `source` is
    "curated", "models.dev:<provider>/<api>" or "unknown". The local Zen/Go
    catalogs (`local_models`) are the only source for the Go-specific
    per-plan dollar allowance and fill in a missing per-request output cap.
    """
    # Normalized api-name index across every models.dev provider.
    index: dict[str, list[tuple[str, str, Any, Any]]] = {}
    md_entry_index: dict[str, dict[str, Any]] = {}
    if models_dev:
        for provider, pdata in models_dev.items():
            if not isinstance(pdata, dict):
                continue
            for api, entry in (pdata.get("models") or {}).items():
                if not isinstance(api, str) or not isinstance(entry, dict):
                    continue
                limit = entry.get("limit") or {}
                mods = entry.get("modalities") or {}
                index.setdefault(_norm_model_key(api), []).append(
                    (
                        provider,
                        api,
                        limit.get("context")
                        if isinstance(limit.get("context"), int)
                        else None,
                        mods.get("input")
                        if isinstance(mods.get("input"), list)
                        else None,
                    )
                )
                md_entry_index.setdefault(_norm_model_key(api), entry)
    resolved: dict[str, dict[str, Any]] = {}
    curated_bare = {k.split("/")[-1]: v for k, v in curated.items()}
    local = {
        str(m.get("id", "")).strip().lower(): _model_limit_fields(m)
        for m in (local_models or ())
        if m.get("id")
    }
    local_row_index = {
        str(m.get("id", "")).strip().lower(): m
        for m in (local_models or ())
        if m.get("id")
    }
    for mid in model_ids:
        bare = mid.split("/", 1)[-1]
        prefixed = mid if "/" in mid else None
        hit = None
        source = "unknown"
        md_entry = md_entry_index.get(_norm_model_key(bare))
        if prefixed and prefixed in curated:
            hit = curated[prefixed]
            source = "curated"
        elif bare in curated:
            hit = curated[bare]
            source = "curated"
        elif bare in curated_bare:
            hit = curated_bare[bare]
            source = "curated"
        else:
            provider = mid.split("/", 1)[0] if "/" in mid else ""
            candidates = index.get(_norm_model_key(bare), [])
            same = [c for c in candidates if c[0] == provider]
            pool = same or sorted(candidates, key=lambda c: c[0])
            if pool:
                provider, _api, context, modalities = pool[0]
                hit = {"context": context, "modalities": modalities}
                source = f"models.dev:{provider}/{_api}"
                if md_entry is None:
                    md_entry = md_entry_index.get(_norm_model_key(bare))
        local_hit = local.get(mid.strip().lower()) or local.get(bare.strip().lower()) or {}
        local_row = local_row_index.get(mid.strip().lower()) or local_row_index.get(bare.strip().lower())
        curated_hit = None
        if prefixed and prefixed in curated:
            curated_hit = curated[prefixed]
        elif bare in curated:
            curated_hit = curated[bare]
        elif bare in curated_bare:
            curated_hit = curated_bare[bare]
        model_types = derive_model_types(local_row, md_entry, curated_hit)
        resolved[mid] = {
            "context": (hit or {}).get("context"),
            "modalities": (hit or {}).get("modalities"),
            "output": (hit or {}).get("output") or local_hit.get("output"),
            "monthly_usage": local_hit.get("monthly_usage"),
            "source": source if hit else "unknown",
            "model_types": model_types,
        }
    return resolved


# --- Provider catalog (key-agnostic model inventory) ---

def _canonical_catalog_key(name: str) -> str:
    """Canonical model identity shared across providers.

    Mirrors `canonicalModel` in core/catalog.js: tier/effort/date suffixes
    stripped, version dots folded to dashes. Keeping both implementations
    identical is what lets a catalog row join ANY account's live inventory.
    """
    return _canonical_model_base(name).replace(".", "-")


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").strip().lower()).strip("-")
    return slug


class ConsoleError(RuntimeError):
    """The OpenCode Console MCP rejected a call or was unreachable."""


class ConsoleClient:
    """Legacy Console MCP client (JSON-RPC over streaming HTTP).

    Kept for compatibility with existing callers and tests. Provider
    inventory now uses `fetch_console_inventory`, which calls the Console
    model list API: some workspaces accept the OIDC token there while
    rejecting the same token at `/console/mcp` with HTTP 403.
    """

    def __init__(self, token: str, url: str = CONSOLE_MCP_URL, timeout: int = 25) -> None:
        if not token:
            raise ConsoleError("no console token (OPENCODE_CONSOLE_TOKEN / OPENCODE_API_KEY)")
        self.token = token
        self.url = url
        self.timeout = timeout
        self.session_id: str | None = None
        self._next_id = 0

    def _post(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        self._next_id += 1
        payload = json.dumps(
            {"jsonrpc": "2.0", "id": self._next_id, "method": method, "params": params or {}}
        ).encode()
        headers = {
            "content-type": "application/json",
            "accept": "application/json, text/event-stream",
            "authorization": f"Bearer {self.token}",
            "user-agent": "opencode-modelselect-maintenance/1.0",
        }
        if self.session_id:
            headers["mcp-session-id"] = self.session_id
        req = Request(self.url, data=payload, method="POST", headers=headers)
        try:
            with urlopen(req, timeout=self.timeout) as resp:
                self.session_id = resp.headers.get("mcp-session-id") or self.session_id
                body = resp.read().decode("utf-8", "replace")
        except HTTPError as e:
            detail = e.read(200).decode("utf-8", "replace")
            raise ConsoleError(f"{method}: HTTP {e.code} {detail[:160]}") from e
        except (URLError, TimeoutError, ValueError) as e:
            raise ConsoleError(f"{method}: {e}") from e
        return _parse_mcp_body(body)

    def initialize(self) -> None:
        self._post(
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "opencode-modelselect-maintenance", "version": "1.0"},
            },
        )

    def call(self, tool: str, arguments: dict[str, Any] | None = None) -> Any:
        message = self._post("tools/call", {"name": tool, "arguments": arguments or {}})
        if "error" in message:
            raise ConsoleError(f"{tool}: {message['error']}")
        result = message.get("result") or {}
        content = result.get("content") or []
        for item in content:
            if isinstance(item, dict) and item.get("type") == "text":
                try:
                    return json.loads(item.get("text") or "null")
                except json.JSONDecodeError as e:
                    raise ConsoleError(f"{tool}: invalid JSON payload") from e
        return result


def _parse_mcp_body(body: str) -> dict[str, Any]:
    """Parse a JSON-RPC response from an SSE (`data:` lines) or plain body."""
    text = (body or "").strip()
    if not text:
        raise ConsoleError("empty console response")
    if text.startswith("{"):
        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            raise ConsoleError("invalid console JSON") from e
    for line in text.splitlines():
        if line.startswith("data:"):
            chunk = line[5:].strip()
            if not chunk:
                continue
            try:
                return json.loads(chunk)
            except json.JSONDecodeError:
                continue
    raise ConsoleError("no JSON-RPC payload in console response")


def _models_dev_provider(models_dev: dict[str, Any] | None, slug: str) -> dict[str, Any] | None:
    if not models_dev:
        return None
    entry = models_dev.get(slug)
    if isinstance(entry, dict):
        return entry
    wanted = _slugify(slug)
    for provider, data in models_dev.items():
        if _slugify(provider) == wanted:
            return data
        if isinstance(data, dict) and _slugify(data.get("name", "")) == wanted:
            return data
    return None


def _models_dev_model(
    models_dev: dict[str, Any] | None, slug: str, model_id: str
) -> tuple[dict[str, Any] | None, str | None]:
    """Resolve (models.dev entry, api id) for a provider/model pair."""
    provider = _models_dev_provider(models_dev, slug)
    if not provider:
        return None, None
    models = provider.get("models") or {}
    entry = models.get(model_id)
    if isinstance(entry, dict):
        return entry, model_id
    wanted = _norm_model_key(model_id)
    for api, candidate in models.items():
        if _norm_model_key(api) == wanted and isinstance(candidate, dict):
            return candidate, api
    return None, None


# Console api block protocol key -> wire-protocol token (the same tokens the
# plugin's ENDPOINT_PACKAGES speaks). Unknown protocols stay None: the model
# keeps the provider default.
_CONSOLE_PROTOCOL_TOKENS = {
    "chat-completions": "chat",
    "responses": "responses",
    "messages": "messages",
    "google": "google",
    "generate-content": "google",
}


def fetch_console_inventory(token: str, providers_cfg: dict[str, Any]) -> dict[str, Any] | None:
    """List the console's providers and models through the Console model API.

    The REST list returns the same providers OpenCode sees, including
    connected ones, and works with the OIDC token the maintenance workflow
    already exchanges. Fail-soft: returns None when the console is
    unreachable or the token is absent/rejected, so a maintenance run
    without console access keeps the previously committed external rows
    (see build_provider_catalog).
    """
    console_cfg = providers_cfg.get("console") or {}
    if console_cfg.get("enabled") is False:
        print("  i Console inventory disabled in config/providers.yaml")
        return None
    if not token:
        print("  w Console inventory unavailable: no console token")
        return None
    aliases = console_cfg.get("slug_aliases") or {}
    engine = providers_cfg.get("engine") or {}
    try:
        payload = fetch_json(
            CONSOLE_MODELS_API_URL,
            timeout=25,
            headers={"authorization": f"Bearer {token}"},
        )
    except (URLError, HTTPError, TimeoutError, ValueError) as e:
        print(f"  w Console inventory unavailable: {e}")
        return None
    if not isinstance(payload, dict):
        print("  w Console inventory returned an unknown shape")
        return None

    providers: list[dict[str, Any]] = []
    for key, item in payload.items():
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or key)
        full_name = str(item.get("name") or key)
        # Console names are workspace-qualified ("Personal / OpenRouter");
        # the catalog uses the provider name alone.
        name = full_name.split(" / ")[-1].strip() or str(key)
        slug = str(
            aliases.get(full_name.lower())
            or aliases.get(name.lower())
            or aliases.get(_slugify(full_name))
            or aliases.get(_slugify(name))
            or _slugify(name)
        )
        if not slug:
            continue
        built_in = pid in engine or _slugify(name) in engine or key in engine
        raw_models = item.get("models") or {}
        model_items = (
            raw_models.items()
            if isinstance(raw_models, dict)
            else [(str(m.get("id") or ""), m) for m in raw_models if isinstance(m, dict)]
        )
        models: list[dict[str, Any]] = []
        for model_id, model in model_items:
            if not isinstance(model, dict):
                continue
            mid = str(model.get("id") or model_id)
            if not mid:
                continue
            # Active only: an entry the Console marks disabled or unavailable
            # is not a routing candidate. Absent flags keep the old default.
            if model.get("enabled") is False or model.get("available") is False:
                continue
            api = model.get("api") if isinstance(model.get("api"), dict) else {}
            # The Console publishes the provider-relative inference base under
            # api.<protocol>.base_url (engine and partner rows alike); the
            # first one is the model's route. The protocol key names the wire
            # format even when the base has no protocol suffix.
            base_url = None
            wire = None
            for proto_name, proto in api.items():
                if isinstance(proto, dict) and isinstance(proto.get("base_url"), str):
                    base_url = proto["base_url"]
                    wire = _CONSOLE_PROTOCOL_TOKENS.get(str(proto_name))
                    break
            models.append(
                {
                    "id": mid,
                    "name": model.get("name") or mid,
                    "type": model.get("type"),
                    "enabled": True,
                    "available": True,
                    "endpoint": base_url,
                    "wire": wire,
                    "pricing": _native_pricing(model),
                    "limit": model.get("limit") if isinstance(model.get("limit"), dict) else {},
                }
            )
        providers.append(
            {
                "conn_id": pid,
                "name": name,
                "slug": slug,
                "built_in": bool(built_in),
                "models": models,
            }
        )
    if not providers:
        print("  w Console inventory returned no providers")
        return None
    print(
        "  v Console inventory: "
        + ", ".join(
            f"{p['name']} ({len(p['models'])} models{', built-in' if p['built_in'] else ''})"
            for p in providers
        )
    )
    return {"providers": providers, "source": CONSOLE_MODELS_API_URL}


def _console_pricing(model: dict[str, Any]) -> dict[str, float | None]:
    """In/out $/1M from a console model entry's native cost block."""
    pricing = model.get("pricing") or {}
    return {
        "input": _parse_price_value(pricing.get("input")),
        "output": _parse_price_value(pricing.get("output")),
    }


def _is_free_price(prices: dict[str, float | None], model_id: str) -> bool:
    """Zero-priced (either leg) or a free-tier id with no published price."""
    pin, pout = prices.get("input"), prices.get("output")
    if pin == 0.0 and (pout == 0.0 or pout is None):
        return True
    if pout == 0.0 and pin is None:
        return True
    if pin is None and pout is None:
        return model_id.endswith("-free") or model_id.endswith(":free")
    return False


def merge_console_candidates(
    all_zen: list[dict[str, Any]],
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    console_inventory: dict[str, Any] | None,
    models_dev: dict[str, Any] | None = None,
) -> tuple[
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
    list[dict[str, Any]],
]:
    """Fold the live Console inventory into the candidate pool.

    Universe: the union of the public Zen/Go catalogs and every active
    Console model (engine and partner providers). Console-only engine rows
    are appended with their published pricing and endpoint. Partner rows are
    provider-scoped ``<provider>/<model>`` refs so two providers serving the
    same bare id never collide in scoring or in the config maps; their
    endpoint is the entry's custom base URL (or the conn-id route) and their
    price the Console cost, with models.dev as gap-fill.

    Free/paid membership follows the price and is carried on each partner
    row as `free` (zero-priced); the caller assembles the tiers so engine
    rows keep their own endpoints.

    Returns ``(all_zen, free_models, go_models, partner_models)``.
    """
    zen_ids = {str(m.get("id")) for m in all_zen}
    go_ids = {str(m.get("id")) for m in go_models}
    free_ids = {str(m.get("id")) for m in free_models}
    partner_models: list[dict[str, Any]] = []
    seen_partner: set[str] = set()

    for provider in (console_inventory or {}).get("providers") or []:
        if not isinstance(provider, dict):
            continue
        slug = str(provider.get("slug") or "")
        conn = str(provider.get("conn_id") or "")
        if not slug:
            continue
        for model in provider.get("models") or []:
            if not isinstance(model, dict):
                continue
            mid = str(model.get("id") or "")
            if not mid:
                continue
            entry = dict(model)
            prices = _console_pricing(entry)
            if prices["input"] is None and prices["output"] is None and models_dev:
                md_entry, _api = _models_dev_model(models_dev, slug, mid)
                if md_entry is None:
                    md_entry, _api = _models_dev_model(
                        models_dev, slug, _canonical_model_base(mid)
                    )
                cost = (md_entry or {}).get("cost") or {}
                prices = {
                    "input": _to_float(cost.get("input")),
                    "output": _to_float(cost.get("output")),
                }
            entry["pricing"] = prices
            if not entry.get("endpoint") and conn:
                entry["endpoint"] = f"{CUSTOM_INFERENCE_BASE}/{conn}"
            free = _is_free_price(prices, mid)

            if provider.get("built_in"):
                # Engine rows keep their bare id: the public catalog is the
                # primary list, Console only adds what it does not publish.
                if slug == "opencode-go":
                    if mid not in go_ids:
                        go_ids.add(mid)
                        go_models.append(entry)
                        entry["provider"] = slug
                elif mid not in zen_ids:
                    zen_ids.add(mid)
                    all_zen.append(entry)
                    entry["provider"] = slug
                if free and mid not in free_ids:
                    free_ids.add(mid)
                    free_models.append(entry)
                continue

            ref = f"{slug}/{mid}"
            if ref in seen_partner:
                continue
            seen_partner.add(ref)
            entry["id"] = ref
            entry["provider"] = slug
            entry["console"] = True
            entry["free"] = free
            partner_models.append(entry)
    return all_zen, free_models, go_models, partner_models


def _row(
    provider: str,
    model_id: str,
    provider_class: str,
    cost: dict[str, float | None],
    context: int | None,
    media_in: list[str] | None,
    media_out: list[str] | None = None,
    name: str | None = None,
    output: int | None = None,
    monthly_usage: dict[str, float] | None = None,
    model_types: list[str] | None = None,
) -> dict[str, Any]:
    blended = cost.get("blended")
    free = blended is not None and blended == 0
    row: dict[str, Any] = {
        "provider": provider,
        "id": model_id,
        "canonical": _canonical_catalog_key(model_id),
        "name": name or model_id,
        "class": "free" if free else provider_class,
        "free": free,
        "input_cost": cost.get("input"),
        "output_cost": cost.get("output"),
        "blended_cost": blended,
        "context": context,
        "media_in": media_in or ["text"],
        "media_out": media_out or ["text"],
    }
    if output is not None:
        row["output"] = output
    if monthly_usage:
        row["monthly_usage"] = monthly_usage
    if model_types:
        row["model_types"] = list(model_types)
    return row


def build_provider_catalog(
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    all_zen_models: list[dict[str, Any]],
    price_lookup: dict[str, dict[str, Any]] | None,
    cost_blend: tuple[float, float],
    capability_map: dict[str, dict[str, Any]],
    models_dev: dict[str, Any] | None,
    providers_cfg: dict[str, Any],
    console_inventory: dict[str, Any] | None,
    previous: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Assemble the in-memory provider catalog.

    Published only as registry variants in data/model-registry-v2.json
    (see build_model_registry); the flat catalog shape also feeds the
    generated provider docs and the config resolvable-id checks. Rows
    describe capabilities only (cost, context, media). Enabled flags,
    quota state and budgets stay out: the action and the plugin resolve
    those with the key they actually run under.
    """
    w_in, w_out = cost_blend
    engine_cfg = providers_cfg.get("engine") or {}
    providers: dict[str, Any] = {}
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()

    engine_sources = (
        ("opencode", all_zen_models, "zen"),
        ("opencode-go", go_models, "go"),
    )
    for provider, models, default_class in engine_sources:
        cfg = engine_cfg.get(provider) or {}
        providers[provider] = {
            "name": cfg.get("name") or provider,
            "class": cfg.get("class") or default_class,
            "source": cfg.get("cost_source") or "opencode-docs",
        }
        for model in models:
            mid = str(model.get("id") or "")
            if not mid:
                continue
            key = f"{provider}/{mid}"
            if key in seen:
                continue
            seen.add(key)
            caps = capability_map.get(mid) or {}
            rows.append(
                _row(
                    provider,
                    mid,
                    str(providers[provider]["class"]),
                    get_model_cost(mid, price_lookup, w_in, w_out),
                    caps.get("context"),
                    caps.get("modalities"),
                    name=model.get("name"),
                    output=caps.get("output"),
                    monthly_usage=caps.get("monthly_usage"),
                    model_types=caps.get("model_types"),
                )
            )

    external_providers = [
        p
        for p in (console_inventory or {}).get("providers") or []
        if isinstance(p, dict) and not p.get("built_in") and p.get("slug")
    ]
    if external_providers:
        for provider in external_providers:
            slug = str(provider["slug"])
            providers[slug] = {
                "name": provider.get("name") or slug,
                "class": "external",
                "source": "console",
            }
            for model in provider.get("models") or []:
                mid = str(model.get("id") or "")
                if not mid:
                    continue
                key = f"{slug}/{mid}"
                if key in seen:
                    continue
                seen.add(key)
                entry, api = _models_dev_model(models_dev, slug, mid)
                cost_field = (entry or {}).get("cost") or {}
                console_cost = model.get("pricing") or {}

                def _price_leg(key: str) -> float | None:
                    # The Console model entry is authoritative for its own
                    # provider; models.dev fills a leg it does not publish.
                    native = _parse_price_value(console_cost.get(key))
                    return native if native is not None else _to_float(cost_field.get(key))

                cost = {
                    "input": _price_leg("input"),
                    "output": _price_leg("output"),
                    "blended": None,
                }
                if cost["input"] is not None and cost["output"] is not None:
                    cost["blended"] = round(cost["input"] * w_in + cost["output"] * w_out, 6)
                limit = (entry or {}).get("limit") or {}
                console_limit = model.get("limit") or {}
                context = limit.get("context")
                if not isinstance(context, int):
                    context = console_limit.get("context")
                modalities = (entry or {}).get("modalities") or {}
                caps = capability_map.get(mid) or {}
                model_types = caps.get("model_types")
                if not model_types:
                    model_types = derive_model_types(
                        {"type": model.get("type"), "modalities": modalities},
                        entry,
                        None,
                    )
                rows.append(
                    _row(
                        slug,
                        mid,
                        "external",
                        cost,
                        context if isinstance(context, int) else None,
                        modalities.get("input") if isinstance(modalities.get("input"), list) else None,
                        modalities.get("output") if isinstance(modalities.get("output"), list) else None,
                        name=model.get("name"),
                        model_types=model_types,
                    )
                )
    elif previous:
        # No console access this run: keep the previously catalogued
        # external providers verbatim (their prices still come from
        # models.dev, so only the inventory is stale).
        for provider, info in (previous.get("providers") or {}).items():
            if provider in providers or not isinstance(info, dict):
                continue
            if info.get("class") != "external":
                continue
            providers[provider] = info
        for row in previous.get("models") or []:
            if not isinstance(row, dict):
                continue
            key = f"{row.get('provider')}/{row.get('id')}"
            if key in seen or row.get("class") == "free" and row.get("provider") not in providers:
                continue
            if row.get("provider") in providers and row.get("provider") not in engine_cfg:
                seen.add(key)
                rows.append(row)
        print("  i Console unavailable: reused the previously catalogued external rows")

    rows.sort(key=lambda r: (str(r["provider"]), str(r["canonical"]), str(r["id"])))
    return {
        "timestamp": datetime.now(UTC).isoformat(),
        "sources": {
            "zen": ZEN_PRICING_URL,
            "go": GO_PRICING_URL,
            "models_dev": MODELS_DEV_URL,
            "console": (
                (console_inventory.get("source") or CONSOLE_MODELS_API_URL)
                if console_inventory
                else None
            ),
        },
        "providers": providers,
        "models": rows,
    }


def catalog_index(catalog: dict[str, Any] | None) -> dict[str, Any]:
    """Index a provider catalog by `provider/id` ref and by canonical id."""
    by_ref: dict[str, str] = {}
    by_canonical: dict[str, list[dict[str, Any]]] = {}
    for row in (catalog or {}).get("models") or []:
        if not isinstance(row, dict):
            continue
        canonical = str(row.get("canonical") or _canonical_catalog_key(row.get("id") or ""))
        provider = str(row.get("provider") or "")
        model = str(row.get("id") or "")
        if provider and model:
            by_ref[f"{provider}/{model}"] = canonical
        if canonical:
            by_canonical.setdefault(canonical, []).append(row)
    return {"by_ref": by_ref, "by_canonical": by_canonical}


def _resolvable_model_sets(
    index: dict[str, Any] | None,
    registry: dict[str, Any] | None,
) -> tuple[set[str], set[str]]:
    """Refs and canonical ids present in this run's catalog index and registry.

    Matching mirrors `core/model-ref.js` (`normModelName`) and
    `core/registry.js` (`modelEntry`): refs are compared lowercased, canonical
    ids drop the provider prefix and tier/effort suffixes. An id outside these
    sets is skipped silently by `core/chain.js::rowsForModel` and
    `core/registry.js::modelEntry` at runtime, so maintenance must not publish
    it in a routing config.
    """
    refs: set[str] = set()
    canonical: set[str] = set()
    for ref in (index or {}).get("by_ref") or {}:
        refs.add(str(ref).lower())
        canonical.add(_canonical_catalog_key(str(ref)))
    for key in (index or {}).get("by_canonical") or {}:
        canonical.add(_canonical_catalog_key(str(key)))
    models = (registry or {}).get("models") or {}
    if isinstance(models, list):
        models = {
            str((entry or {}).get("id") or (entry or {}).get("model") or ""): entry
            for entry in models
            if isinstance(entry, dict)
        }
    if isinstance(models, dict):
        for key, entry in models.items():
            canonical.add(_canonical_catalog_key(str(key)))
            if not isinstance(entry, dict):
                continue
            if entry.get("id"):
                canonical.add(_canonical_catalog_key(str(entry["id"])))
            for variant in entry.get("variants") or []:
                if not isinstance(variant, dict):
                    continue
                provider = str(variant.get("provider") or "")
                model = str(variant.get("model") or "")
                if provider and model:
                    refs.add(f"{provider}/{model}".lower())
                if model:
                    canonical.add(_canonical_catalog_key(model))
    return refs, canonical


def _model_resolves(
    model: Any,
    refs: set[str],
    canonical: set[str],
) -> bool:
    """True when a model id resolves in this run's inventory (case-insensitive)."""
    raw = str(model or "").strip()
    if not raw:
        return False
    return raw.lower() in refs or _canonical_catalog_key(raw) in canonical


def _variant_order(variant: dict[str, Any]) -> tuple:
    """Registry file order: free first, cheapest, engine provider first."""
    cost = variant.get("cost")
    provider = str(variant.get("provider") or "")
    return (
        0 if variant.get("free") else 1,
        cost if isinstance(cost, (int, float)) else float("inf"),
        0 if provider in ("opencode", "opencode-go") else 1,
        provider,
        str(variant.get("model") or ""),
    )


def fetch_model_pages() -> dict[str, str]:
    """Fetch models.dev canonical model pages (`{canonical: "lab/model"}`)."""
    data = fetch_json("https://models.dev/models.json?type=all", timeout=30)
    if not isinstance(data, dict):
        return {}
    pages: dict[str, str] = {}
    for key in data:
        if isinstance(key, str) and "/" in key:
            pages.setdefault(_canonical_catalog_key(key), key)
    print(f"  v models.dev model pages: {len(pages)}")
    return pages


def _model_description_url(
    provider: str, ref: str, canonical: str, model_pages: dict[str, str]
) -> str | None:
    """Best description URL for one provider variant (first available wins)."""
    if provider == "openrouter":
        path = str(ref or canonical).split(":")[0].removeprefix("openrouter/")
        if "/" in path:
            return f"https://openrouter.ai/{path}"
    if provider == "hugging-face" and "/" in str(ref or ""):
        return f"https://huggingface.co/{str(ref).split(':')[0]}"
    key = (
        model_pages.get(_canonical_catalog_key(ref))
        or model_pages.get(canonical)
        or model_pages.get(_canonical_catalog_key(str(ref).split("-", 1)[-1]))
    )
    if key:
        return f"https://models.dev/models/{key}"
    return None


def build_model_registry(
    catalog: dict[str, Any] | None,
    livebench: dict[str, Any] | None = None,
    model_pages: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Assemble data/model-registry-v2.json (provider-model v2).

    One entry per canonical model, listing every provider variant that
    serves it with its cost and free/non-free state. This is the sole
    published inventory: v1 chain consumers flatten the variants into
    catalog rows (`core/catalog.js`) and v2 consumers resolve variants
    directly (`core/registry.js`). The catalog `providers` map rides
    along so a later run can reuse external console rows from the
    registry alone (see `_catalog_from_registry`).
    """
    models: dict[str, Any] = {}
    for row in (catalog or {}).get("models") or []:
        if not isinstance(row, dict):
            continue
        provider = str(row.get("provider") or "")
        model_id = str(row.get("id") or "")
        if not provider or not model_id:
            continue
        canonical = str(row.get("canonical") or _canonical_catalog_key(model_id))
        if not canonical:
            continue
        cost = row.get("blended_cost")
        free = row.get("class") == "free" or row.get("free") is True or cost == 0
        entry = models.setdefault(
            canonical,
            {"id": canonical, "name": canonical, "variants": []},
        )
        name = str(row.get("name") or "")
        if name and entry["name"] == canonical:
            entry["name"] = name
        variant = {
            "provider": provider,
            "model": model_id,
            "free": bool(free),
            "cost": cost if isinstance(cost, (int, float)) else None,
            "input_cost": row.get("input_cost"),
            "output_cost": row.get("output_cost"),
            "context": row.get("context"),
            "media_in": row.get("media_in") or ["text"],
        }
        if row.get("output") is not None:
            variant["output"] = row["output"]
        if row.get("monthly_usage"):
            variant["monthly_usage"] = row["monthly_usage"]
        if row.get("model_types"):
            variant["model_types"] = row["model_types"]
        entry["variants"].append(variant)

    pages = model_pages or {}
    for entry in models.values():
        entry["variants"].sort(key=_variant_order)
        for v in entry["variants"]:
            url = _model_description_url(
                str(v.get("provider") or ""),
                str(v.get("model") or ""),
                entry["id"],
                pages,
            )
            if url:
                entry["url"] = url
                break
        if isinstance(livebench, dict) and livebench:
            score = get_model_score(entry["id"], livebench, "overall")
            if score is not None:
                entry["score"] = round(float(score), 2)

    return {
        "schema_version": MODEL_SCHEMA_VERSION,
        "timestamp": datetime.now(UTC).isoformat(),
        "providers": (catalog or {}).get("providers") or {},
        "models": {key: models[key] for key in sorted(models)},
    }


def _catalog_from_registry(registry: Any) -> dict[str, Any] | None:
    """Rebuild the in-memory catalog shape from a published registry.

    Used as the `previous` input when a run has no Console access: the
    external rows are kept verbatim from the last published inventory,
    exactly as the retired flat catalog file provided them.
    """
    if not isinstance(registry, dict) or not isinstance(registry.get("models"), dict):
        return None
    providers = registry.get("providers") if isinstance(registry.get("providers"), dict) else {}
    rows: list[dict[str, Any]] = []
    for canonical, entry in registry["models"].items():
        if not isinstance(entry, dict):
            continue
        for variant in entry.get("variants") or []:
            if not isinstance(variant, dict):
                continue
            provider = str(variant.get("provider") or "")
            info = providers.get(provider) if isinstance(providers.get(provider), dict) else {}
            cost = variant.get("cost")
            rows.append({
                "provider": provider,
                "id": variant.get("model"),
                "canonical": canonical,
                "name": variant.get("name") or entry.get("name"),
                "class": "free" if variant.get("free") else info.get("class") or "external",
                "free": bool(variant.get("free")),
                "input_cost": variant.get("input_cost"),
                "output_cost": variant.get("output_cost"),
                "blended_cost": cost,
                "context": variant.get("context"),
                "media_in": variant.get("media_in"),
                "media_out": variant.get("media_out"),
                "output": variant.get("output"),
                "monthly_usage": variant.get("monthly_usage"),
                "model_types": variant.get("model_types"),
            })
    return {"providers": providers, "models": rows}


def write_model_registry(registry: dict[str, Any]) -> bool:
    """Write data/model-registry-v2.json; True when the content changed."""
    if MODEL_REGISTRY_PATH.exists():
        try:
            current = load_json(MODEL_REGISTRY_PATH)
        except (OSError, json.JSONDecodeError):
            current = None
        if isinstance(current, dict):
            left = {k: v for k, v in current.items() if k != "timestamp"}
            right = {k: v for k, v in registry.items() if k != "timestamp"}
            if left == right:
                print("  v Model registry unchanged")
                return False
    save_json(MODEL_REGISTRY_PATH, registry)
    print(
        f"  ! Model registry updated — wrote {MODEL_REGISTRY_PATH} "
        f"({len(registry.get('models') or {})} models, schema v{MODEL_SCHEMA_VERSION})"
    )
    return True


def _task_ranked(
    go_ranked: list[dict[str, Any]],
    free_ranked: list[dict[str, Any]],
    index: dict[str, Any],
) -> list[dict[str, Any]]:
    """Compact provider-agnostic ranking for one task type.

    One entry per canonical model (score kept once, not per provider), in
    score order, with `free` set when any provider serves it at zero cost.
    The action and the plugin expand each canonical into its provider rows
    from the catalog (`core/chain.js`), so the config never repeats a model
    once per provider.
    """
    best: dict[str, Any] = {}
    for row in [*go_ranked, *free_ranked]:
        if not isinstance(row, dict):
            continue
        model = str(row.get("model") or "")
        score = row.get("score")
        if not model:
            continue
        if score is not None and not isinstance(score, (int, float)):
            continue
        canonical = index["by_ref"].get(model) or _canonical_catalog_key(model)
        if _is_meta_model(canonical):
            continue
        if canonical not in best or (score is not None and (best[canonical] is None or score > best[canonical])):
            best[canonical] = (float(score) if score is not None else None)
    ranked = []
    for model, score in sorted(best.items(), key=lambda kv: (kv[1] is None, -(kv[1] or 0), kv[0])):
        entry = {"model": model, "score": (round(score, 2) if score is not None else None)}
        ranked.append(entry)
    for row in ranked:
        rows = index["by_canonical"].get(row["model"]) or []
        row["free"] = any(r.get("class") == "free" for r in rows)
    return ranked


# --- Model Fetching ---

def _model_rows(raw: Any, label: str, *, quiet: bool = False) -> list[dict[str, Any]]:
    """Keep only usable model rows from a catalog payload.

    Rows must be objects with a non-empty string `id`: later passes index
    pricing and endpoints by `m["id"]`, so a malformed row would abort the
    whole maintenance run with a KeyError/AttributeError. `quiet` silences
    the not-a-list report for optional sources (e.g. a previously saved
    catalog) where an absent payload is normal.
    """
    if not isinstance(raw, list):
        if not quiet:
            print(f"  x {label} catalog: data is not a list — using 0 models")
        return []
    rows: list[dict[str, Any]] = []
    skipped = 0
    for row in raw:
        if not isinstance(row, dict):
            skipped += 1
            continue
        mid = row.get("id")
        if not isinstance(mid, str) or not mid.strip():
            skipped += 1
            continue
        rows.append(row)
    if skipped and not quiet:
        print(f"  w {label} catalog: skipped {skipped} malformed row(s)")
    return rows


def fetch_opencode_models() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Fetch Zen (free) and Go (paid) model catalogs.

    Prices come from the model-list JSON APIs' native
    `cost.text.{input,output}.price` — the authoritative, current rate for
    both Zen and Go. The Go API also carries `go.monthly_usage` per plan,
    read by `_model_limit_fields`. The docs pricing HTML is used only for the
    endpoint table (wire protocol) and to fill a price the API omits; a docs
    cell like "$4.00 $2.00" shows old and discounted prices together and is
    no longer allowed to override the API's current value.

    The usable free list is the union of `-free`-suffixed ids and any model
    published as "Free" by the native cost or the docs pricing page (e.g.
    `big-pickle`, which has no `-free` suffix).
    """
    print("-> Fetching OpenCode model catalogs...")

    zen_data = fetch_json(ZEN_URL)
    if not isinstance(zen_data, dict) or not zen_data:
        print("  x Failed to fetch Zen models")
        return [], []
    all_zen = _model_rows(zen_data.get("data"), "Zen")

    go_data = fetch_json(GO_URL)
    if isinstance(go_data, dict) and go_data:
        go_models = _model_rows(go_data.get("data"), "Go")
    else:
        go_models = []
        print("  x Failed to fetch Go models")

    # Native API prices are authoritative: every catalog row carries
    # cost.text.*.price, including Go-only ids that have no docs table row
    # (e.g. `muse-spark-1.2-contributor`).
    pricing: dict[str, dict[str, Any]] = {}
    for m in all_zen + go_models:
        native = _native_pricing(m)
        if native:
            pricing[m["id"]] = native

    # Docs pages: endpoint table (wire protocol) + gap-filler prices. When a
    # page is unreachable, reuse the last run's values so the saved catalog
    # stays populated.
    zen_fetched = fetch_zen_pricing()
    endpoints: dict[str, str] = {}
    doc_pricing: dict[str, dict[str, Any]] = {}
    go_doc_pricing: dict[str, dict[str, Any]] = {}
    go_endpoints: dict[str, str] = {}
    if zen_fetched is None:
        prev = load_json(ZEN_MODELS_PATH) if ZEN_MODELS_PATH.exists() else {}
        if not isinstance(prev, dict):
            prev = {}
        prev_all = _model_rows(prev.get("all"), "Zen (saved)", quiet=True)
        doc_pricing = {
            m["id"]: m["pricing"]
            for m in prev_all
            if m.get("pricing")
        }
        endpoints = {
            m["id"]: m["endpoint"]
            for m in prev_all
            if m.get("endpoint")
        }
        print("  w Zen pricing: reusing previously fetched prices/endpoints")
    else:
        doc_pricing, endpoints = zen_fetched
        fetched_go = fetch_go_pricing()
        if fetched_go is None:
            prev_go = load_json(GO_MODELS_PATH) if GO_MODELS_PATH.exists() else {}
            if not isinstance(prev_go, dict):
                prev_go = {}
            prev_go_rows = _model_rows(prev_go.get("data"), "Go (saved)", quiet=True)
            go_doc_pricing = {
                m["id"]: m["pricing"]
                for m in prev_go_rows
                if m.get("pricing")
            }
            go_endpoints = {
                m["id"]: m["endpoint"]
                for m in prev_go_rows
                if m.get("endpoint")
            }
            if go_doc_pricing:
                print("  w Go pricing: reusing previously fetched prices")
        else:
            go_doc_pricing, go_endpoints = fetched_go

    # Native wins; the docs only fill ids the API did not price. The Go
    # endpoint table takes precedence for shared bare ids (e.g. Gemini is
    # `/inference/google` on Zen but `/inference/go/google` on Go).
    for mid, info in doc_pricing.items():
        pricing.setdefault(mid, info)
    for mid, info in go_doc_pricing.items():
        pricing.setdefault(mid, info)
    for mid, url in go_endpoints.items():
        endpoints.setdefault(mid, url)

    free_by_pricing: set[str] = set()
    for m in all_zen:
        info = pricing.get(m["id"])
        if info:
            m["pricing"] = info
            if info.get("free"):
                free_by_pricing.add(m["id"])
        endpoint = _endpoint_url_for(endpoints, m["id"])
        if not endpoint:
            api = m.get("api") or {}
            proto = m.get("recommended_api")
            base_url = (api.get(proto) or {}).get("base_url") if isinstance(api.get(proto), dict) else None
            suffix = {
                "chat-completions": "/chat/completions",
                "responses": "/responses",
                "messages": "/messages",
            }.get(str(proto or ""))
            if base_url and suffix:
                endpoint = str(base_url).rstrip("/") + suffix
        if endpoint:
            m["endpoint"] = endpoint

    free_models = [
        m for m in all_zen
        if m.get("id", "").endswith("-free") or m["id"] in free_by_pricing
    ]
    save_json(
        ZEN_MODELS_PATH,
        {"all": all_zen, "free": free_models, "pricing_source": PRICING_SOURCE},
    )
    print(
        f"  v Zen: {len(all_zen)} total, {len(free_models)} free "
        + f"({len(free_by_pricing)} via pricing)"
    )

    for m in go_models:
        info = pricing.get(m["id"])
        if info:
            m["pricing"] = info
        endpoint = _endpoint_url_for(go_endpoints, m["id"]) or _endpoint_url_for(endpoints, m["id"])
        if not endpoint:
            api = m.get("api") or {}
            proto = m.get("recommended_api")
            base_url = (api.get(proto) or {}).get("base_url") if isinstance(api.get(proto), dict) else None
            suffix = {
                "chat-completions": "/chat/completions",
                "responses": "/responses",
                "messages": "/messages",
            }.get(str(proto or ""))
            if base_url and suffix:
                endpoint = str(base_url).rstrip("/") + suffix
        if endpoint:
            m["endpoint"] = endpoint
    save_json(
        GO_MODELS_PATH,
        {"data": go_models, "pricing_source": PRICING_SOURCE},
    )
    print(f"  v Go: {len(go_models)} models")

    return free_models, go_models


def _discover_dates_from_tree() -> list[str]:
    """List every published snapshot date from the LiveBench site repo's git tree.

    Queries the GitHub API for the recursive git tree of
    LiveBench/livebench.github.io and regexes every `table_YYYY_MM_DD.csv`
    file under `public/`. This is the authoritative, machine-readable source of
    all snapshots available on livebench.ai (the changelog lags the live site).
    Returns dates as `YYYY_MM_DD` strings, newest first.
    """
    data = fetch_json(LIVEBENCH_GITHUB_IO_TREE_URL)
    if not data:
        return []
    dates: set[str] = set()
    for entry in data.get("tree", []):
        path = entry.get("path", "")
        m = re.search(r"table_(\d{4}_\d{2}_\d{2})\.csv$", path)
        if m:
            dates.add(m.group(1))
    return sorted(dates, reverse=True)


def _parse_changelog_dates() -> list[str]:
    """Parse snapshot dates from the LiveBench changelog (newest first).

    The changelog uses `### YYYY-MM-DD` headers. It is a secondary hint only:
    it often lags the snapshots actually published on livebench.ai.
    """
    text = fetch_text(LIVEBENCH_CHANGELOG_URL)
    if not text:
        return []
    matches = re.findall(r"^###\s+(\d{4}-\d{2}-\d{2})\s*$", text, re.MULTILINE)
    return [d.replace("-", "_") for d in matches]


def _probe_recent_dates(days_back: int = 180) -> list[str]:
    """Last-resort discovery: probe daily CSV URLs on livebench.ai.

    Walks back from today until a snapshot responds, returning at most one
    date. Used only when the git tree and changelog sources are unavailable.
    """
    today = datetime.now(UTC).date()
    for i in range(days_back):
        date_str = (today - timedelta(days=i)).strftime("%Y_%m_%d")
        if fetch_livebench_csv(date_str):
            return [date_str]
    return []


def get_livebench_snapshot_dates() -> list[str]:
    """Discover all LiveBench snapshot dates available on livebench.ai, newest first.

    The git tree of LiveBench/livebench.github.io is the primary source: it is
    exactly the set of CSVs the live site can serve (livebench.ai is GitHub
    Pages deployed from that repo). The LiveBench/LiveBench changelog is only
    used as a fallback when the tree API is unreachable, and direct URL probing
    as a last resort.
    """
    dates = _discover_dates_from_tree()
    if dates:
        return dates
    dates = _parse_changelog_dates()
    if dates:
        return dates
    return _probe_recent_dates()


def fetch_livebench() -> dict[str, Any]:
    """Fetch and parse LiveBench leaderboard data (v2 primary, v1 fallback).

    LiveBench 2.0 (v2) is the primary source: releases are discovered from
    the site's JS bundle and served from ``livebench.ai/data/<release>/table.csv``.
    v1 snapshots (the legacy per-task CSV format) are still fetched so that
    models absent from v2 retain their historical benchmark scores.
    v2 entries overwrite v1 entries for models present in both.
    """
    print("-> Fetching LiveBench leaderboard...")

    # --- 1. LiveBench v2 (primary) ---
    v2_releases = _discover_v2_releases()
    v2_models: dict[str, dict[str, float]] = {}
    v2_snapshot: str | None = None
    v2_source: str | None = None
    if v2_releases:
        release_id = v2_releases[0]
        v2_snapshot = f"{release_id[:4]}-{release_id[4:6]}-{release_id[6:8]}"
        v2_source = f"{LIVEBENCH_V2_DATA_BASE}/{release_id}/table.csv"
        csv_text = fetch_text(v2_source)
        if csv_text:
            v2_models = parse_livebench_v2_csv(csv_text)
            print(f"  v LiveBench v2 ({v2_snapshot}): {len(v2_models)} models parsed")
        else:
            print(f"  x Failed to fetch v2 CSV from {v2_source}")
            v2_snapshot = None
            v2_source = None
    else:
        print("  w No LiveBench v2 releases discovered")

    # --- 2. LiveBench v1 (historical + models without v2 data) ---
    v1_result = _fetch_livebench_v1()
    v1_models: dict[str, dict[str, float]] = v1_result.get("models", {})
    v1_snapshot = v1_result.get("_snapshot_date")
    v1_source = v1_result.get("_source")

    # --- 3. Merge: v2 takes priority, v1 fills gaps ---
    merged = dict(v1_models)
    for name, scores in v2_models.items():
        merged[name] = scores

    v2_count = len(v2_models)
    v1_only = len(merged) - v2_count

    if not merged:
        print("  w No LiveBench data available, using empty scores")
        save_json(LIVEBENCH_PATH, {"models": {}})
        return {"models": {}}

    result: dict[str, Any] = {
        "_snapshot_date": v2_snapshot or v1_snapshot,
        "_source": v2_source or v1_source,
        "_v1_snapshot_date": v1_snapshot,
        "_v1_source": v1_source,
        "models": merged,
    }
    save_json(LIVEBENCH_PATH, result)

    if v2_count:
        print(f"  v LiveBench v2: {v2_count} models")
    if v1_only:
        print(f"  v LiveBench v1-only: {v1_only} models (kept for coverage)")
    print(f"  v Total models: {len(merged)}")
    return result


def _fetch_livebench_v1() -> dict[str, Any]:
    """Fetch and merge LiveBench v1 (legacy) snapshot CSVs.

    Snapshot dates are discovered from the LiveBench/livebench.github.io git
    tree. The newest snapshot is fetched from ``livebench.ai`` (or the
    github.io raw mirror), then any models missing from it are filled in
    from older snapshots (newest wins on conflicts).
    Returns ``{"_snapshot_date", "_source", "models"}`` — empty dicts on failure.
    """
    dates = get_livebench_snapshot_dates()
    if not dates:
        return {"_snapshot_date": None, "_source": None, "models": {}}
    print(f"  v v1: discovered {len(dates)} snapshot(s); newest: {dates[0]}")

    # Primary snapshot: newest date whose CSV parses.
    primary = None
    for date_str in dates:
        csv_text = fetch_livebench_csv(date_str)
        if not csv_text:
            continue
        scores = parse_livebench_csv(csv_text)
        if scores:
            primary = (date_str, scores)
            break
    if not primary:
        return {"_snapshot_date": None, "_source": None, "models": {}}

    snapshot_date, scores = primary
    # Merge models missing from the newest snapshot from older snapshots.
    merged = dict(scores)
    merged_from: list[tuple[str, int]] = []
    for date_str in dates:
        if date_str == snapshot_date:
            continue
        older_text = fetch_livebench_csv(date_str)
        if not older_text:
            continue
        older = parse_livebench_csv(older_text)
        if not older:
            continue
        missing = {name for name in older if name not in merged}
        for name in missing:
            merged[name] = older[name]
        if missing:
            merged_from.append((date_str, len(missing)))

    print(f"  v v1 CSV ({snapshot_date}): {len(scores)} models parsed")
    for date_str, count in merged_from:
        print(f"  v  + merged {count} model(s) from {date_str}")
    if merged_from:
        print(f"  v v1 total after merge: {len(merged)}")

    return {
        "_snapshot_date": snapshot_date,
        "_source": f"{LIVEBENCH_BASE}/table_{snapshot_date}.csv",
        "models": merged,
    }


# Central Model Config ---
# The maintenance run writes data/model-config.json — the single source of
# truth for which model each task-type runs. Downstream workflows preselect it
# at startup via the select-model action (action.yml), which fails closed: no
# default models exist, so an unreachable or missing config aborts the step.
_MODEL_CONFIG_CACHE: dict[str, Any] | None = None


def _load_model_config() -> dict[str, Any]:
    """Load the committed central model config (cached per run)."""
    global _MODEL_CONFIG_CACHE
    if _MODEL_CONFIG_CACHE is None:
        _MODEL_CONFIG_CACHE = {}
        if MODEL_CONFIG_PATH.exists():
            try:
                _MODEL_CONFIG_CACHE = load_json(MODEL_CONFIG_PATH)
            except (OSError, json.JSONDecodeError) as e:
                print(f"  w Failed to read {MODEL_CONFIG_PATH}: {e}")
    assert _MODEL_CONFIG_CACHE is not None
    return _MODEL_CONFIG_CACHE


def _endpoint_url_for(endpoints: dict[str, str], model_id: str) -> str | None:
    """Endpoint URL for a model id, with the pricing-style fallback chain.

    exact id -> normalised (prefix/`-free` stripped) -> canonical base
    (`-contributor`/`-unlimited`/effort/`-<N>x`/date stripped). Variant rows
    share their base's protocol (e.g. `muse-spark-1.2-contributor-free`
    serves on the base row's `/responses` endpoint).
    """
    if not model_id or not endpoints:
        return None
    key = model_id.strip().lower()
    if key in endpoints:
        return endpoints[key]
    norm = _normalise_model_for_lookup(model_id)
    if norm in endpoints:
        return endpoints[norm]
    base = _canonical_model_base(model_id)
    return endpoints.get(base)


def _endpoint_token(url: str | None) -> str | None:
    """Map a full endpoint URL to the wire-protocol token for the plugin.

    `responses` -> OpenAI Responses, `messages` -> Anthropic Messages,
    `chat` -> OpenAI-compatible chat completions, `systemone` -> systemone,
    `google` -> Google Generative AI (`:generateContent`, per-model
    `.../google/v1beta/models/<id>` routes). Empty values return None so
    callers keep the provider default protocol (chat).
    """
    if not url:
        return None
    path = url.rstrip("/")
    # Console-connected partner models dispatch through the custom inference
    # route; it is its own wire protocol (the proxy composes the protocol
    # path), never the incoming `chat` token.
    if CUSTOM_ENDPOINT_MARKER in path:
        return "custom"
    for suffix, token in (
        ("/chat/completions", "chat"),
        ("/responses", "responses"),
        ("/messages", "messages"),
        ("/systemone", "systemone"),
    ):
        if path.endswith(suffix):
            return token
    if "/google/v1beta/" in path:
        return "google"
    return None


# Wire-protocol tokens the dispatch can actually serve. Mirrors the
# plugin's ROUTABLE_ENDPOINTS (plugin/src/shared/select.js): `systemone`
# (Jev refinement models) has no package mapping, and `None` (unknown)
# inherits a default the refine step refuses — both are filtered to the
# next ranked model at runtime. Ranking them would poison the budget
# walk (the GitHub Action has no refine step) and mislead the Models
# tab, so they are excluded from the per-task chains here.
# `custom` is the Console partner route (/inference/custom/<conn_id>).
ROUTABLE_TOKENS = frozenset({"chat", "responses", "messages", "google", "custom"})

# Wire protocols the `protocol` map may carry. `custom` is a ROUTE label, not
# a protocol: partner rows publish the wire format their Console api block
# names, with `chat` as the OpenAI-compatible default and `decisions` /
# `systemone` for decision models. Unknown stays None, never `chat`.
TRANSLATABLE_PROTOCOLS = frozenset({"chat", "responses", "messages", "google"})
PROTOCOL_TOKENS = TRANSLATABLE_PROTOCOLS | {"systemone", "decisions"}
ENGINE_PROVIDER_SLUGS = frozenset({"opencode", "opencode-go"})


def _protocol_for(
    token: str | None,
    provider: str,
    *,
    wire: str | None = None,
    model_types: list[str] | None = None,
    model_kind: str | None = None,
    model_id: str | None = None,
) -> str | None:
    """Wire protocol for one model, separate from its route label.

    `custom` names a route (/inference/custom/<conn_id>), never a protocol:
    a partner row publishes the wire format its Console api block declares
    (`wire`), defaults to `chat` when it is OpenAI-compatible, and decision
    models publish `decisions` (OpenRouter) or `systemone` (engine).
    """
    types = {str(t).strip().lower() for t in (model_types or [])}
    decision = str(model_kind or "").strip().lower() == "decision" or "decision" in types
    if not decision and model_id:
        decision = bool(_DECISION_NAME_RE.search(str(model_id)))
    if decision and token in (None, "custom"):
        return "systemone" if provider in ENGINE_PROVIDER_SLUGS else "decisions"
    if token == "custom":
        return wire if wire in TRANSLATABLE_PROTOCOLS else "chat"
    if token in PROTOCOL_TOKENS:
        return token
    return None

# Mirror of the plugin's FALLBACK_ENDPOINTS (plugin/src/shared/select.js)
# for models whose config entry is missing. Same precedence as the
# plugin's endpointFor: config `endpoints` map first, then the `claude-`
# prefix rule, then this table. Keep in sync — both sides point at each
# other.
FALLBACK_ENDPOINTS = {
    "muse-spark-1.3-contributor-free": "responses",
    "muse-spark-1.2-contributor-free": "responses",
    "muse-spark-1.3-contributor": "responses",
    "muse-spark-1.2-contributor": "responses",
    "gpt-5.6-luna": "responses",
    "gpt-6-luna": "responses",
    "grok-4.5": "responses",
    "grok-4.6": "responses",
    "grok-4.7": "responses",
    "qwen3.5-plus": "messages",
    "qwen3.6-plus": "messages",
    "qwen3.7-plus": "messages",
    "qwen3.7-max": "messages",
    "qwen3.8-flash": "messages",
    "jev-1.13-free": "systemone",
    # Google-native models dispatch as chat through the proxy (Console
    # translates); the native route 404s from OpenCode (see the
    # GOOGLE_CHAT_BASE_PATH remap above).
    "gemini-4-argon-contributor": "chat",
    "gemini-4-argon": "chat",
    "gemini-3-flash": "chat",
    "gemini-3.1-pro": "chat",
    "gemini-3.5-flash": "chat",
    "gemini-3.5-flash-lite": "chat",
    "gemini-3.6-flash": "chat",
    "gemini-3.7-flash": "chat",
    "gemini-3.8-flash": "chat",
}


def resolve_endpoint_token(model_id: str, endpoints_map: dict[str, str]) -> str | None:
    """Resolve a bare model id to its wire-protocol token.

    Mirrors the plugin's endpointFor: config `endpoints` map first, then
    the `claude-` prefix rule, then FALLBACK_ENDPOINTS, else None.
    """
    token = endpoints_map.get(model_id)
    if isinstance(token, str):
        return token
    if model_id.startswith("claude-"):
        return "messages"
    return FALLBACK_ENDPOINTS.get(model_id)


def _endpoint_base_path(url: str | None) -> str | None:
    """Return the provider-relative API base path for a model endpoint URL.

    Model endpoints are not always rooted at the provider's default OpenAI
    base (for example, Claude uses `/inference/anthropic/v1` and Gemini uses
    `/inference/google`). The plugin proxy combines this path with the live
    provider origin, preserving host-specific auth while honoring the model's
    actual endpoint.
    """
    if not url:
        return None
    try:
        path = urlsplit(url).path.rstrip("/")
    except (TypeError, ValueError):
        return None
    # Custom partner routes are already a provider-relative base
    # (/inference/custom/<conn_id>) with no protocol suffix.
    if CUSTOM_ENDPOINT_MARKER in path:
        head, _, tail = path.partition(CUSTOM_ENDPOINT_MARKER)
        conn = tail.split("/", 1)[0]
        return f"{head}{CUSTOM_ENDPOINT_MARKER}{conn}" if conn else None
    for suffix in ("/chat/completions", "/responses", "/messages"):
        if path.endswith(suffix):
            return path[: -len(suffix)] or "/"
    marker = "/v1beta/models/"
    if "/google" in path and marker in path:
        return path.split(marker, 1)[0].rstrip("/") or "/"
    return None


def _rank_models_for_config(
    model_ids: list[str],
    livebench: dict[str, Any],
    priority: str,
    price_lookup: dict[str, dict[str, Any]] | None,
    cost_blend: tuple[float, float],
    engine: str | Callable[[str], str],
    tt: dict[str, Any] | None = None,
    capabilities: dict[str, dict[str, Any]] | None = None,
    routable: set[str] | None = None,
    allow_null_scores: bool = False,
    task_model_types: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Rank models best-to-worst for a config tier entry.

    Ordered by LiveBench score descending (blended-cost ascending, then name,
    as tie-breaks). Each entry carries prefixed model, score and in/out/blended
    $/1M costs (None when unknown). Models without a score are excluded.
    `engine` is a provider prefix for bare ids, or a per-id resolver when the
    list mixes engines (paid tier: Zen, Go and partners); a provider-scoped
    partner ref keeps its own prefix.
    When `tt` (task-type dict) is given, per-model priorities are used
    (v2 models get `priority_v2`); otherwise the single `priority` string
    applies to all models. When `capabilities` (bare id ->
    {"context", "output", "monthly_usage", "modalities"}) is given, each
    entry also carries the per-request `context`/`output` token caps and the
    Go per-plan dollar `monthly_usage`, None when unknown; when omitted the
    keys are left out (legacy shape). When `routable` (a set of bare
    ids) is given, models outside it are skipped: only dispatchable wire
    protocols belong in a routing chain — `systemone` refinement models
    and endpoint-less ids would fail at dispatch (the plugin's refine
    step filters them; the GitHub Action has no such step).
    """
    w_in, w_out = cost_blend
    ranked = []
    for mid in model_ids:
        if _is_meta_model(mid):
            continue
        if routable is not None and mid not in routable:
            continue
        # compatibility filter
        if task_model_types:
            caps = (capabilities or {}).get(mid, {}) if capabilities is not None else {}
            mts = caps.get("model_types")
            if mts and not (set(mts) & set(task_model_types)):
                continue
        prio = _model_priority(tt, mid, livebench) if tt else priority
        if get_model_score(mid, livebench, "overall") is None:
            continue
        score = get_model_score(mid, livebench, prio)
        if score is None and not allow_null_scores:
            continue
        cost = (
            get_model_cost(mid, price_lookup, w_in, w_out)
            if price_lookup is not None
            else {"input": None, "output": None, "blended": None}
        )
        row: dict[str, Any] = {
            "model": _add_model_prefix(
                mid, engine=engine(mid) if callable(engine) else engine
            ),
            "score": score,
            "input_cost": cost["input"],
            "output_cost": cost["output"],
            "blended_cost": cost["blended"],
        }
        if capabilities is not None:
            caps = capabilities.get(mid, {})
            row["context"] = caps.get("context")
            row["modalities"] = caps.get("modalities")
            row["output"] = caps.get("output")
            row["monthly_usage"] = caps.get("monthly_usage")
            if caps.get("model_types"):
                row["model_types"] = caps.get("model_types")
        ranked.append(row)
    ranked.sort(
        key=lambda e: (
            e["score"] is None,
            -(e["score"] or 0),
            e["blended_cost"] is None,
            e["blended_cost"] or 0,
            e["model"],
        )
    )
    return ranked


def generate_model_config(
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    task_types: list[dict[str, Any]],
    threshold_pct: float,
    go_ids: set[str],
    price_lookup: dict[str, dict[str, Any]] | None = None,
    cost_blend: tuple[float, float] | None = None,
    capabilities: dict[str, dict[str, Any]] | None = None,
    catalog: dict[str, Any] | None = None,
    registry: dict[str, Any] | None = None,
) -> bool:
    """Compute the central model config and write it directly.

    The committed data/model-config.json is the actual configuration and the
    maintenance run owns it: the freshly computed models are written in place
    and committed by the workflow, immediately becoming the new selection
    target. It is keyed by task-type only, so any downstream workflow can
    preselect a model with the select-model action. Each entry uses the best
    free/paid models for the task type (prefixed, e.g. `opencode-go/kimi-k3`)
    after the blended cost selector and the free-first policy.

    The in-memory `catalog` adds the provider-agnostic `ranked` list: one
    entry per canonical model. Availability, provider choice and failover
    are resolved at runtime by `core/chain.js` against the published
    registry inventory, so the config stays valid for any account/key.

    Every task id is verified against this run's catalog index / v2 registry
    before publication: ids the runtime cannot resolve are dropped, and a task
    with no remaining id is omitted entirely. Hard-coded hint ids are never
    published — they are not scored in this run and are a common source of
    "not in runtime inventory" cascades.

    This file is the sole published task contract. Each entry also carries
    the task meta (`label`, `description`, `jev_criteria`, optional
    `agent`) the plugin's Jev refinement reads, copied from
    config/task-types.yaml — the yaml stays the only human-edited source.
    The v2 task view (canonical `models` order per task) is derived from
    `ranked` at runtime by `core/registry.js`; no separate v2 file is
    published. Tier rankings publish slim `{model, score}` rows only:
    costs/capabilities live once in the registry inventory, and the
    budget walk reads them there.

    Returns True when the written config differs from the previous commit
    (i.e. the models actually changed).
    """
    task_map: dict[str, Any] = {}
    blend = cost_blend or DEFAULT_COST_BLEND
    index = catalog_index(catalog)
    refs, canonical = _resolvable_model_sets(index, registry)
    probe_models = {}
    probe_endpoints = {}
    free_ids = [m["id"] for m in free_models]
    tier_go_ids = [m["id"] for m in go_models]

    def engine_for(mid: str) -> str:
        """Provider prefix for a candidate id.

        Partner refs are already ``<provider>/<model>``; bare engine ids are
        ``opencode-go`` when the Go catalog serves them, else ``opencode``.
        """
        if "/" in mid:
            return mid.split("/", 1)[0]
        return "opencode-go" if mid in go_ids else "opencode"

    # Routing chains only admit dispatchable wire protocols (mirrors the
    # plugin's refine filter; the Action's budget walk has no such step).
    endpoint_tokens = {
        m["id"]: _endpoint_token(m.get("endpoint")) or m.get("wire")
        for m in (*free_models, *go_models)
        if m.get("id") and (_endpoint_token(m.get("endpoint")) or m.get("wire"))
    }
    routable_ids = {
        mid
        for mid in list(dict.fromkeys([*free_ids, *tier_go_ids]))
        if resolve_endpoint_token(mid, endpoint_tokens) in ROUTABLE_TOKENS
    }
    excluded = sorted({*free_ids, *tier_go_ids} - routable_ids)
    if excluded:
        print(f"  w Excluding {len(excluded)} unroutable from rankings: {', '.join(excluded)}")
    # Normalized probe metadata for routable refs only.
    for _m in (*free_models, *go_models):
        _mid = str(_m.get("id") or "")
        if not _mid:
            continue
        _tok = _endpoint_token(_m.get("endpoint")) or _m.get("wire")
        _ref = _add_model_prefix(_mid, go_ids)
        if _mid not in routable_ids:
            continue
        probe_models[_ref] = _mid.split("/")[-1]
        probe_endpoints[_ref] = [_tok] if _tok in ("chat", "responses") else ["chat", "responses"]
    for tt in task_types:
        name = tt["name"]
        priority = tt.get("priority", "overall")
        think = str(tt.get("think") or "").strip().lower()
        # Never publish hard-coded hint ids: they are unscored in this run and
        # are a common source of "not in runtime inventory" cascades.
        task_model_types = tt.get("model_types") or []
        allow_unscored = False
        best_free, best_go = get_best_models_for_task(
            name, free_models, go_models, livebench, task_types,
            price_lookup, blend, threshold_pct, allow_defaults=False,
            allow_unscored=allow_unscored, task_model_types=task_model_types,
        )
        best_free, best_go = apply_free_first_rule(
            best_free, best_go, livebench, priority, threshold_pct,
            task_types=task_types, task_type=name,
        )
        go_ranked = _rank_models_for_config(
            tier_go_ids, livebench, priority, price_lookup, blend,
            engine=engine_for, tt=tt, capabilities=capabilities,
            routable=routable_ids, allow_null_scores=allow_unscored,
            task_model_types=task_model_types,
        )
        free_ranked = _rank_models_for_config(
            free_ids, livebench, priority, price_lookup, blend,
            engine=engine_for, tt=tt, capabilities=capabilities,
            routable=routable_ids, allow_null_scores=allow_unscored,
            task_model_types=task_model_types,
        )
        if allow_unscored and not go_ranked and not free_ranked:
            go_ranked = _rank_models_for_config(
                tier_go_ids, livebench, priority, price_lookup, blend,
                engine=engine_for, tt=tt, capabilities=capabilities,
                routable=routable_ids, allow_null_scores=True,
                task_model_types=None,
            )
            free_ranked = _rank_models_for_config(
                free_ids, livebench, priority, price_lookup, blend,
                engine=engine_for, tt=tt, capabilities=capabilities,
                routable=routable_ids, allow_null_scores=True,
                task_model_types=None,
            )
        # Only publish ids this run's catalog index / v2 registry can resolve;
        # chain.js and registry.js skip unknown ids silently at runtime.
        go_ranked = [
            r for r in go_ranked
            if _model_resolves(r.get("model"), refs, canonical)
        ]
        free_ranked = [
            r for r in free_ranked
            if _model_resolves(r.get("model"), refs, canonical)
        ]
        ranked = [
            r for r in _task_ranked(go_ranked, free_ranked, index)
            if _model_resolves(r.get("model"), refs, canonical)
        ]
        go_ref = _add_model_prefix(best_go, go_ids) if best_go else None
        free_ref = _add_model_prefix(best_free, go_ids) if best_free else None
        if go_ref and not _model_resolves(go_ref, refs, canonical):
            print(f"  w {name}: go pick {go_ref} not in this run's inventory — omitted")
            go_ref = None
        if free_ref and not _model_resolves(free_ref, refs, canonical):
            print(f"  w {name}: free pick {free_ref} not in this run's inventory — omitted")
            free_ref = None
        if not (go_ref or free_ref or ranked):
            print(f"  w {name}: no scored model resolves in this run's inventory — omitting task")
            continue
        # Task meta for the plugin's Jev refinement and the extension
        # views, copied from config/task-types.yaml (the sole human-edited
        # source). `jev_criteria` is primary with no fallback: empty means
        # the category is ignored by Jev. `agent` publishes only when set.
        meta: dict[str, Any] = {
            "label": tt.get("label", name),
            "description": tt.get("description", ""),
            "jev_criteria": str(tt.get("jev_criteria", "") or "").strip(),
        }
        agent = str(tt.get("agent", "") or "").strip()
        if agent:
            meta["agent"] = agent
        # Normalized probe metadata for this task's free model (when present),
        # so the select-model action need not strip prefixes or guess endpoints.
        _probe_model = probe_models.get(free_ref) if free_ref else None
        _probe_endpoints = probe_endpoints.get(free_ref) if free_ref else None
        task_map[name] = {
            **meta,
            "model_types": [str(x) for x in (tt.get("model_types") or [])],
            "go": go_ref,
            "free": free_ref,
            "probe-model": _probe_model,
            "probe_model": _probe_model,
            "probe-endpoints": _probe_endpoints,
            "probe_endpoints": _probe_endpoints,
            # Reasoning-effort hint (default|minimal|low|medium|high|xhigh)
            # for the plugin status file and the OpenChamber Work Status
            # view. Invalid or missing values publish as null (rendered
            # as "—").
            "think": think if think in _THINK_LEVELS else None,
            # Slim best-to-worst ranking per tier (`{model, score}` only)
            # so the select-model action can walk down to a cheaper fit
            # when `max-cost` filters the pick; costs/capabilities are
            # read from the registry inventory, never repeated here.
            "go_ranked": [{"model": r["model"], "score": r["score"]} for r in go_ranked],
            "free_ranked": [{"model": r["model"], "score": r["score"]} for r in free_ranked],
            # Provider-agnostic ranking (one row per canonical model); the
            # v2 task view (canonical order) is derived from this list at
            # runtime. Consumers expand it into `(provider, model)`
            # candidates from the registry inventory and filter by their
            # own availability.
            "ranked": ranked,
        }

    # Google-native models (Gemini) dispatch through the proxy as chat,
    # translated by the Console: the native Google route 404s from
    # OpenCode (the catalog `generate-content` api key is unknown to the
    # host, and virtual entry api/base overrides do not take effect on
    # dispatch — verified live Oct 2026). The base below must therefore
    # be the engine's OpenAI base, never the native `/google` path.
    # Revisit if the host gains generate-content support.
    GOOGLE_CHAT_BASE_PATH = {
        "opencode": "/inference/openai/v1",
        "opencode-go": "/inference/go/openai/v1",
    }

    # Wire-protocol + base path per candidate. The bare-id `endpoints` map
    # keeps engine rows under their historical bare key; partner refs are
    # keyed in full (<provider>/<model>) so a shared bare id never collides.
    # `endpoint_paths` is always keyed by the provider-scoped ref.
    endpoints: dict[str, str] = {}
    endpoint_paths: dict[str, str] = {}
    # Normalized probe metadata lives in the precomputed `probe_models` /
    # `probe_endpoints` maps above (routable refs only); do not rebuild here.
    for m in (*free_models, *go_models):
        mid = str(m.get("id") or "")
        if not mid:
            continue
        token = _endpoint_token(m.get("endpoint")) or m.get("wire")
        if token:
            endpoints.setdefault(mid, token)
        base_path = _endpoint_base_path(m.get("endpoint"))
        if base_path:
            endpoint_paths.setdefault(_add_model_prefix(mid, go_ids), base_path)

    proposed = {
        "timestamp": datetime.now(UTC).isoformat(),
        "livebench_snapshot": livebench.get("_snapshot_date")
        if isinstance(livebench, dict)
        else None,
        "task-types": task_map,
        # Model id (bare for engine rows, provider-scoped for partners) ->
        # wire-protocol token, so the plugin can put a picked model on the
        # right endpoint (responses/messages/chat/custom) instead of
        # inheriting the provider default. Models with unknown endpoints are
        # omitted (provider default applies).
        "endpoints": endpoints,
        # Fully qualified model ref -> provider-relative API base path. The
        # same bare model id may be published on different paths by Zen and
        # Go, so unlike `endpoints` this map is keyed by provider/model.
        "endpoint_paths": endpoint_paths,
        # Normalized probe model id (bare, no engine prefix) per model ref,
        # so consumers need not strip prefixes themselves.
        "probe-model": probe_models,
        "probe_model": probe_models,
        # Normalized probe endpoint shapes per model ref (subset of
        # {chat, responses}); avoids probing both shapes for every model.
        "probe-endpoints": probe_endpoints,
        "probe_endpoints": probe_endpoints,
    }
    # Remap google-native rows to the translating chat route (see above).
    for ref in list(proposed["endpoint_paths"]):
        if ref.split("/")[0] not in GOOGLE_CHAT_BASE_PATH:
            continue
        bare = ref.split("/")[-1]
        if proposed["endpoints"].get(bare) == "google":
            engine = ref.split("/")[0]
            chat_base = GOOGLE_CHAT_BASE_PATH.get(engine)
            if chat_base:
                proposed["endpoints"][bare] = "chat"
                proposed["endpoint_paths"][ref] = chat_base
                print(f"  i {ref}: google-native route remapped to proxy chat ({chat_base})")

    # Wire protocol per model, separate from the route label: `custom` is a
    # route, so its protocol comes from the Console api block or the model
    # type (decision models). Keyed like `endpoints` (bare engine id,
    # provider-scoped partner ref) so protocolFor resolves the same way.
    protocols: dict[str, str] = {}
    for m in (*free_models, *go_models):
        mid = str(m.get("id") or "")
        if not mid:
            continue
        token = endpoints.get(mid) or _endpoint_token(m.get("endpoint")) or m.get("wire")
        caps = (capabilities or {}).get(mid) or {}
        proto = _protocol_for(
            token,
            engine_for(mid),
            wire=m.get("wire"),
            model_types=caps.get("model_types") or m.get("model_types") or [],
            model_kind=m.get("type"),
            model_id=mid,
        )
        if proto:
            protocols.setdefault(mid, proto)
    proposed["protocol"] = protocols

    if not MODEL_CONFIG_PATH.exists():
        # No committed config yet: write the computed one so the action has
        # a target to resolve from.
        save_json(MODEL_CONFIG_PATH, proposed)
        print(f"  ! No committed config found — wrote initial config to {MODEL_CONFIG_PATH}")
        return True

    current = _load_model_config()
    current_task_types = current.get("task-types") or {}
    if (
        current_task_types == proposed["task-types"]
        and (current.get("endpoints") or {}) == proposed["endpoints"]
        and (current.get("endpoint_paths") or {}) == proposed["endpoint_paths"]
        and (current.get("protocol") or {}) == proposed["protocol"]
        and (current.get("probe-model") or current.get("probe_model") or {}) == proposed["probe-model"]
        and (current.get("probe-endpoints") or current.get("probe_endpoints") or {}) == proposed["probe-endpoints"]
    ):
        print("  v Central model config unchanged")
        return False

    save_json(MODEL_CONFIG_PATH, proposed)
    print(f"  ! Central model config updated — wrote {MODEL_CONFIG_PATH} (committed by the workflow)")
    return True


# --- Scoring & Recommendations ---
# LiveBench data is stored as {"models": {name: {subscores...}}, "_source": ...}
# This helper unwraps it for the scoring functions.
def _lb_models(livebench: object) -> dict[str, dict[str, float]]:
    # livebench comes from JSON/YAML data and may not be a dict at runtime
    if not isinstance(livebench, dict):
        return {}
    if "models" in livebench and isinstance(livebench["models"], dict):
        return livebench["models"]
    # Backwards-compat: treat dict itself as the model map
    return {k: v for k, v in livebench.items() if not k.startswith("_")}


def _fold_version_dots(name: str) -> str:
    """Fold version dots to dashes (canonical registry ids use `1-0`, LiveBench `1.0`)."""
    return str(name or "").replace(".", "-")


# Canonical registry ids that LiveBench publishes under a shorter/brandless
# name. Keys and values are dot-folded, lowercased canonical bases.
_LIVE_BENCH_ID_ALIASES: dict[str, str] = {
    "amazon-ergo-1-0": "ergo-1-0",
}


def _is_meta_model(model_name: str) -> bool:
    """True for virtual router/meta models that must never be scored or ranked."""
    raw = str(model_name or "").strip().lower()
    base = raw.rsplit("/", 1)[-1]
    return raw in META_MODELS or base in _META_BASE_NAMES


def _alias_lookup_keys(name: str) -> tuple[str, ...]:
    """Alias targets for a normalised/canonical model key (empty when none)."""
    alias = _LIVE_BENCH_ID_ALIASES.get(name)
    return (alias,) if alias else ()


def _alias_source_keys(name: str) -> tuple[str, ...]:
    """Canonical ids that resolve to a given LiveBench key."""
    return tuple(k for k, v in _LIVE_BENCH_ID_ALIASES.items() if v == name)


def _normalise_model_for_lookup(model_name: str) -> str:
    """Normalise a model name for LiveBench lookup.

    Strips the provider prefix (e.g. `opencode/`, `opencode-go/`) and the `-free`
    suffix that OpenCode uses for free-tier variants but LiveBench doesn't include.
    Folds version dots to dashes so canonical registry ids (`amazon-ergo-1-0`,
    `muse-spark-1-3`) match LiveBench's dotted spellings (`ergo-1.0`,
    `muse-spark-1.3`). Also normalises case and trims whitespace.
    """
    name = model_name.strip().lower()
    # Strip provider prefix (e.g. opencode/deepseek-v4-flash -> deepseek-v4-flash)
    if "/" in name and not name.startswith("http"):
        name = name.rsplit("/", 1)[-1]
    # Strip -free suffix (OpenCode free version indicator, not part of model name)
    name = name.removesuffix("-free")
    return _fold_version_dots(name)


# Variant suffixes that denote the same underlying model under a different
# serving tier or config. `contributor` = heavily discounted data-collection
# tier, `unlimited` = flat-rate tier, `free` = zero-charge tier.
_CANONICAL_VARIANT_SUFFIXES = ("contributor", "unlimited", "free")
# LiveBench effort/config suffixes (e.g. `muse-spark-1.3-xhigh`,
# `claude-opus-4-8-max-effort`, `gpt-5-high`). Longest first so compound
# forms (`max-effort`) strip before their tails (`max`).
_CANONICAL_EFFORT_SUFFIXES = (
    "max-effort",
    "high-effort",
    "medium-effort",
    "low-effort",
    "xhigh",
    "high",
    "medium",
    "low",
    "max",
)
_NX_SUFFIX_RE = re.compile(r"-(\d+)x$")
_DATE_SUFFIX_RES = (
    re.compile(r"-\d{4}-\d{2}-\d{2}$"),
    re.compile(r"-\d{8}$"),
)


def _parse_nx_multiplier(name: str) -> tuple[str, int] | None:
    """Split a `-<N>x` scale suffix: ("foo-2x") -> ("foo", 2). Else None."""
    m = _NX_SUFFIX_RE.search(name)
    if not m:
        return None
    try:
        mult = int(m.group(1))
    except ValueError:
        return None
    if mult <= 0:
        return None
    return name[: m.start()], mult


def _canonical_model_base(model_name: str) -> str:
    """Reduce a model id to its underlying base for score/price matching.

    Strips provider prefix, lowercases, then iteratively strips (outermost
    first): `-free`/`-contributor`/`-unlimited` tier variants, `-<N>x` scale
    variants, LiveBench effort suffixes (`-xhigh`, `-high`, `-max-effort`,
    ...), and trailing snapshot dates (`-YYYY-MM-DD`, `-YYYYMMDD`).

    Both `-` and `:` are accepted as the tier/effort separator (e.g. a
    provider alias like `provider/modello:free` collapses like
    `opencode/modello-free` -> `modello`).
    Examples:
      `opencode/muse-spark-1.3-contributor-free` -> `muse-spark-1.3`
      `muse-spark-1.3-xhigh` -> `muse-spark-1.3`
      `claude-opus-4-8-max-effort` -> `claude-opus-4-8`
      `openrouter/gemini-4-argon:free` -> `gemini-4-argon`
    """
    name = model_name.strip().lower()
    if "/" in name and not name.startswith("http"):
        name = name.rsplit("/", 1)[-1]
    changed = True
    while changed:
        changed = False
        for sfx in _CANONICAL_VARIANT_SUFFIXES + _CANONICAL_EFFORT_SUFFIXES:
            for sep in ("-", ":"):
                token = f"{sep}{sfx}"
                if name.endswith(token) and len(name) > len(token):
                    name = name[: -len(token)]
                    changed = True
                    break
        if changed:
            continue
        if changed:
            continue
        nx = _parse_nx_multiplier(name)
        if nx and nx[0]:
            name = nx[0]
            changed = True
            continue
        for rx in _DATE_SUFFIX_RES:
            if rx.search(name):
                name = rx.sub("", name)
                changed = True
                break
    return name


def get_model_score(model_name: str, livebench: dict[str, Any], subscore: str) -> float | None:
    """Get a model's subscore from LiveBench data or static fallback (case-insensitive, suffix-stripped)."""
    s = _get_model_score_and_source(model_name, livebench, subscore)
    return s[0] if s else None


def _model_priority(tt: dict[str, Any], model_id: str, livebench: dict[str, Any]) -> str:
    """Get the priority subscore for a task type, preferring v2 when the model has v2 data.

    Task types carry both `priority` (v1 subscore name) and `priority_v2`
    (v2 subscore name).  For v2 models the v2 name is used; for v1-only
    models the v1 name is used.  Falls back to `priority` when `priority_v2`
    is absent.
    """
    if get_model_source(model_id, livebench) == "livebench-v2":
        return tt.get("priority_v2", tt.get("priority", "overall"))
    return tt.get("priority", "overall")


def _is_v2_entry(scores: dict[str, Any]) -> bool:
    """True when a LiveBench model entry came from v2 data (has long_agentic)."""
    return "long_agentic" in scores


def _lb_get_subscore(
    scores: dict[str, Any], subscore: str
) -> tuple[float | None, str]:
    """Get a subscore from a LiveBench model entry, applying v2 aliases.

    Returns ``(score, source)`` where source is ``"livebench-v2"`` when the
    entry is v2 data, ``"livebench"`` when it is v1 data.  For v2 entries a
    missing subscore is retried through ``_V2_SUBSCORE_ALIASES`` (e.g.
    ``vision`` → ``design``); if the alias is also absent the score is None
    and callers fall back to static scores.
    """
    score = scores.get(subscore)
    source = "livebench-v2" if _is_v2_entry(scores) else "livebench"
    if score is None and source == "livebench-v2":
        alias = _V2_SUBSCORE_ALIASES.get(subscore)
        if alias:
            score = scores.get(alias)
    return score, source


def _get_model_score_and_source(
    model_name: str, livebench: dict, subscore: str
) -> tuple[float | None, str] | None:
    """Like get_model_score but returns (score, source) where source is
    'livebench-v2', 'livebench', 'fallback', or 'benchmark'."""
    if _is_meta_model(model_name):
        return None
    models = _lb_models(livebench)
    targets = list(dict.fromkeys(
        [_normalise_model_for_lookup(model_name)]
        + list(_alias_lookup_keys(_normalise_model_for_lookup(model_name)))
    ))
    bases = list(dict.fromkeys(
        [_canonical_model_base(model_name)]
        + list(_alias_lookup_keys(_canonical_model_base(model_name)))
    ))

    # 1. Try LiveBench data
    for k, v in models.items():
        if _normalise_model_for_lookup(k) in targets:
            return _lb_get_subscore(v, subscore)
    # Canonical base match: `muse-spark-1.3-contributor` (catalog) and
    # `muse-spark-1.3-xhigh` (LiveBench) both reduce to `muse-spark-1-3`.
    # When several LiveBench rows share a base, prefer the highest subscore.
    best: tuple[float | None, str] | None = None
    for k, v in models.items():
        if _canonical_model_base(k) in bases and bases:
            score, src = _lb_get_subscore(v, subscore)
            if best is None or (
                score is not None
                and (best[0] is None or score > best[0])
            ):
                best = (score, src)
    if best is not None:
        return best
    for k, v in models.items():
        k_norm = _normalise_model_for_lookup(k)
        if any(t and (t in k_norm or k_norm in t) for t in targets):
            return _lb_get_subscore(v, subscore)

    # 2. Try static fallback config
    fallback = _get_fallback_scores()
    name_lc = model_name.strip().lower()
    if name_lc in fallback:
        return (fallback[name_lc].get(subscore), "fallback")
    for name, scores in fallback.items():
        if _normalise_model_for_lookup(name) in targets:
            return (scores.get(subscore), "fallback")
    for name, scores in fallback.items():
        k_norm = _normalise_model_for_lookup(name)
        if any(t and (t in k_norm or k_norm in t) for t in targets):
            return (scores.get(subscore), "fallback")

    # 3. Try backup benchmark cache (coarse Pass/Fail-derived estimates)
    benchmark = _get_benchmark_scores()
    bmodels = benchmark.get("models", {}) if isinstance(benchmark, dict) else {}
    if not isinstance(bmodels, dict):
        bmodels = {}
    for key in (name_lc, *targets, *bases):
        entry = bmodels.get(key)
        if isinstance(entry, dict):
            scores = entry.get("scores")
            if isinstance(scores, dict) and scores.get(subscore) is not None:
                return (scores.get(subscore), "benchmark")
    for name, entry in bmodels.items():
        if not isinstance(entry, dict):
            continue
        scores = entry.get("scores")
        if not isinstance(scores, dict) or scores.get(subscore) is None:
            continue
        k_norm = _normalise_model_for_lookup(name)
        if k_norm in targets or _canonical_model_base(name) in bases:
            return (scores.get(subscore), "benchmark")
        if any(t and (t in k_norm or k_norm in t) for t in targets):
            return (scores.get(subscore), "benchmark")
    return None


def get_model_source(model_name: str, livebench: dict[str, Any]) -> str:
    """Determine the data source for a model: 'livebench-v2', 'livebench', 'fallback', 'benchmark', or 'missing'."""
    s = _get_model_score_and_source(model_name, livebench, "overall")
    if s:
        return s[1]
    return "missing"


# --- Token Cost ---
def _parse_price_value(cell: Any) -> float | None:
    """Parse a Zen pricing cell into $/1M tokens.

    "Free" -> 0.0, "$1.50" -> 1.5, None/"-"/"" -> None (unknown).
    """
    if cell is None:
        return None
    text = str(cell).strip()
    if not text or text == "-":
        return None
    if text.lower() == "free":
        return 0.0
    m = re.search(r"\$?\s*([0-9]+(?:\.[0-9]+)?)", text)
    if not m:
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None


def _native_cost_prices(model: dict[str, Any]) -> dict[str, float | None]:
    """Read `$/1M` legs from a catalog model's native `cost` object.

    Every Zen/Go catalog row carries `cost.text.{input,output}.price` — the
    current rate published by the API, which is now the primary price source.
    `cost.multipliers` describe future/conditional changes and are
    deliberately ignored, as is the second price in a docs cell such as
    "$4.00 $2.00".
    """
    cost = model.get("cost")
    text = cost.get("text") if isinstance(cost, dict) else None
    if not isinstance(text, dict):
        return {"input": None, "output": None}
    out: dict[str, float | None] = {}
    for side in ("input", "output"):
        leg = text.get(side)
        out[side] = _to_float(leg.get("price")) if isinstance(leg, dict) else None
    return out


def _native_pricing(model: dict[str, Any]) -> dict[str, Any] | None:
    """Build a pricing row from a catalog model's native `cost` object.

    Both model-list APIs (`/zen/v1/models` and `/zen/go/v1/models`) publish
    `cost.text.{input,output}.price` in $/1M for every model, including Go
    ids with no row on the docs pricing page (e.g.
    `muse-spark-1.2-contributor`). This is the current, authoritative rate:
    a docs cell like "$4.00 $2.00" shows the old and the discounted price
    together, and reading its first value produced stale costs (e.g.
    gemini-4-argon at $4/$20 instead of the API's $2/$10). `cost.multipliers`
    describe future/conditional changes and stay out of the base rate, as in
    `_native_cost_prices`. Returns None when neither leg is published.
    """
    prices = _native_cost_prices(model)
    if prices["input"] is None and prices["output"] is None:
        return None

    def money(value: float | None) -> str | None:
        if value is None:
            return None
        return "Free" if value == 0.0 else f"${value}"

    cached_read = None
    cost = model.get("cost")
    text = cost.get("text") if isinstance(cost, dict) else None
    if isinstance(text, dict) and isinstance(text.get("input"), dict):
        cache = text["input"].get("cache")
        if isinstance(cache, dict):
            cached_read = money(_to_float(cache.get("read")))
    return {
        "input": money(prices["input"]),
        "output": money(prices["output"]),
        "cached_read": cached_read,
        "cached_write": None,
        "free": prices["input"] == 0.0 and prices["output"] == 0.0,
        "source": "native-cost",
    }


def _model_limit_fields(model: dict[str, Any]) -> dict[str, Any]:
    """Per-request output cap and per-plan Go dollar allowance of one model.

    Neither is a token budget: `limit.output` is the per-request output
    window, and `go.monthly_usage` says how much of a plan's *dollar*
    allowance this model would use if it were the only one used all month.
    Go's actual quota is shared across models and published only as a
    percentage by the usage endpoint.
    """
    limit = model.get("limit") if isinstance(model.get("limit"), dict) else {}
    output = limit.get("output")
    info: dict[str, Any] = {
        "output": output if isinstance(output, int) and output > 0 else None,
    }
    go = model.get("go") if isinstance(model.get("go"), dict) else {}
    usage = go.get("monthly_usage") if isinstance(go.get("monthly_usage"), dict) else {}
    allowance = {
        key: value
        for key in ("go", "go-plus", "go-teams")
        if isinstance((value := usage.get(key)), (int, float)) and value > 0
    }
    info["monthly_usage"] = allowance or None
    return info


def _build_price_lookup(
    zen_models: list[dict[str, Any]],
    free_ids: set[str] | None = None,
    go_models: list[dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Build a model-id -> {input, output} price lookup ($/1M) from pricing.

    Keys are lowercased exact ids; `_lookup_price` also falls back to the
    normalised (prefix/suffix-stripped) and canonical-base forms so Go,
    `-free`, `-contributor`, `-unlimited` and `-<N>x` variants match.
    A docs pricing cell wins; when it has no readable prices the native
    catalog `cost.text.*.price` is used as a fallback (Go-only models are
    often absent from the docs table). Free-tier models without any price
    (e.g. `*-free` ids missing from the pricing page) are treated as Free
    (0.0/0.0); paid models with no price at all stay unknown (None/None).
    """
    lookup: dict[str, dict[str, Any]] = {}
    for m in zen_models:
        mid = str(m.get("id", ""))
        if not mid:
            continue
        pricing = m.get("pricing") or {}
        parsed = {
            "input": _parse_price_value(pricing.get("input")),
            "output": _parse_price_value(pricing.get("output")),
        }
        if parsed["input"] is None and parsed["output"] is None:
            parsed = _native_cost_prices(m)
        lookup[mid.strip().lower()] = parsed
    for m in go_models or ():
        mid = str(m.get("id", ""))
        if not mid:
            continue
        key = mid.strip().lower()
        pricing = m.get("pricing") or {}
        parsed = {
            "input": _parse_price_value(pricing.get("input")),
            "output": _parse_price_value(pricing.get("output")),
        }
        if parsed["input"] is None and parsed["output"] is None:
            parsed = _native_cost_prices(m)
        if key not in lookup or (
            lookup[key].get("input") is None
            and lookup[key].get("output") is None
            and (parsed.get("input") is not None or parsed.get("output") is not None)
        ):
            lookup[key] = parsed
    for fid in free_ids or ():
        key = str(fid).strip().lower()
        if not key:
            continue
        entry = lookup.get(key)
        if entry is None:
            # Free tier by suffix/convention: no charge even when the pricing
            # page has no row for this id.
            lookup[key] = {"input": 0.0, "output": 0.0}
        elif entry.get("input") is None and entry.get("output") is None:
            # Zen catalog row exists but the pricing page has no prices for
            # this free-tier id (e.g. `deepseek-v4-flash-free`): still Free.
            lookup[key] = {"input": 0.0, "output": 0.0}
    return lookup


def _lookup_price(
    model_id: str, price_lookup: dict[str, dict[str, Any]] | None
) -> tuple[float | None, float | None]:
    """Return (input $/1M, output $/1M) for a model id, or (None, None).

    The `pricing` dict is populated from the native API `cost.text.*.price`
    by `fetch_opencode_models`, so the "docs pricing wins" parse below only
    applies to a gap-filled row. Fallback chain: exact id -> normalised
    (prefix/`-free` stripped) -> canonical base
    (`-contributor`/`-unlimited`/effort/`-<N>x`/date stripped).
    A `-<N>x` scale variant with no own row inherits the base price scaled by
    N (e.g. `foo-2x` costs 2x `foo`).
    """
    if not model_id or not price_lookup:
        return None, None
    key = model_id.strip().lower()
    if key in price_lookup:
        entry = price_lookup[key]
        return entry.get("input"), entry.get("output")
    norm = _normalise_model_for_lookup(model_id)
    if norm in price_lookup:
        entry = price_lookup[norm]
        return entry.get("input"), entry.get("output")
    nx = _parse_nx_multiplier(norm) or _parse_nx_multiplier(
        _canonical_model_base(model_id)
    )
    if nx:
        stem, mult = nx
        for cand in (stem, _canonical_model_base(stem)):
            if cand in price_lookup:
                entry = price_lookup[cand]
                pin, pout = entry.get("input"), entry.get("output")
                return (
                    pin * mult if pin is not None else None,
                    pout * mult if pout is not None else None,
                )
    base = _canonical_model_base(model_id)
    if base in price_lookup:
        entry = price_lookup[base]
        return entry.get("input"), entry.get("output")
    return None, None


def _resolve_cost_blend(
    task_types_cfg: dict[str, Any] | None,
    task_types: list[dict[str, Any]] | None = None,
    task_type: str | None = None,
) -> tuple[float, float]:
    """Resolve (input_weight, output_weight) for the blended $/1M cost.

    Global `cost_blend` mapping wins by default; a task-type entry may override
    it with its own `cost_blend`. Weights are normalised to sum to 1.
    """
    w_in, w_out = DEFAULT_COST_BLEND
    if task_types_cfg:
        glob = task_types_cfg.get("cost_blend") or {}
        try:
            w_in = float(glob.get("input_weight", w_in))
            w_out = float(glob.get("output_weight", w_out))
        except (TypeError, ValueError):
            w_in, w_out = DEFAULT_COST_BLEND
    if task_type and task_types:
        tt = next((t for t in task_types if t["name"] == task_type), None)
        override = (tt or {}).get("cost_blend") or {}
        try:
            if "input_weight" in override:
                w_in = float(override["input_weight"])
            if "output_weight" in override:
                w_out = float(override["output_weight"])
        except (TypeError, ValueError):
            pass
    total = w_in + w_out
    if total <= 0:
        return DEFAULT_COST_BLEND
    return w_in / total, w_out / total


def get_model_cost(
    model_id: str,
    price_lookup: dict[str, dict[str, Any]] | None,
    input_weight: float = DEFAULT_COST_BLEND[0],
    output_weight: float = DEFAULT_COST_BLEND[1],
) -> dict[str, float | None]:
    """Return {input, output, blended} $/1M costs for a model id.

    `blended` is None when either leg is unknown. Free models report 0.0.
    """
    price_in, price_out = _lookup_price(model_id, price_lookup)
    blended = None
    if price_in is not None and price_out is not None:
        blended = round(price_in * input_weight + price_out * output_weight, 4)
    return {"input": price_in, "output": price_out, "blended": blended}


def format_cost_pair(price_in: float | None, price_out: float | None) -> str:
    """Format an in/out cost pair: "Free", "$a/$b", "$a in", "$b out" or "—"."""
    if price_in == 0.0 and price_out == 0.0:
        return "Free"
    if price_in is not None and price_out is not None:
        return f"${price_in:g}/${price_out:g}"
    if price_in is not None:
        return f"${price_in:g} in"
    if price_out is not None:
        return f"${price_out:g} out"
    return "—"


def _pick_cheapest_within_threshold(
    scored: list[tuple[str, float, float | None]],
    threshold_pct: float,
) -> str | None:
    """Pick the cheapest model within threshold% of the top score.

    `scored` is [(model_id, score, blended_cost)]. Candidates within
    `threshold_pct` of the best score compete on blended cost (unknown costs
    sort last); ties break on higher score, then alphabetically for stability.
    """
    if not scored:
        return None
    scores = [s for _, s, _ in scored]
    if all(s is None for s in scores):
        # Unscored (typed) models: pick cheapest by blended cost, then name.
        candidates = list(scored)
        candidates.sort(key=lambda x: (x[2] is None, x[2] if x[2] is not None else 0, x[0]))
        return candidates[0][0]
    top = max((s or 0) for s in scores)
    if top <= 0:
        return min(scored, key=lambda x: (-(x[1] or 0), x[0]))[0]
    candidates = [
        (m, s, b) for m, s, b in scored if ((top - (s or 0)) / top) * 100 <= threshold_pct
    ] or sorted(scored, key=lambda x: (-(x[1] or 0), x[0]))[:1]
    candidates.sort(key=lambda x: (x[2] is None, x[2] if x[2] is not None else 0, -(x[1] or 0), x[0]))
    return candidates[0][0]


def get_best_models_for_task(
    task_type: str,
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    task_types: list[dict[str, Any]],
    price_lookup: dict[str, dict[str, Any]] | None = None,
    cost_blend: tuple[float, float] | None = None,
    threshold_pct: float | None = None,
    allow_defaults: bool = True,
    allow_unscored: bool | None = None,
    task_model_types: list[str] | None = None,
) -> tuple[Any, Any]:
    """Find best free and best paid model for a task type.

    Blended selector: when `price_lookup` and `threshold_pct` are given, each
    tier picks the cheapest blended in/out cost ($/1M) among models within
    `threshold_pct` of the tier's top LiveBench score (unknown costs sort
    last, ties break on higher score). Without pricing context this falls back
    to pure best-score selection.

    `allow_defaults=False` suppresses the hard-coded hint ids entirely (used
    by config publishing, where unscored hints would be phantom ids).
    """
    tt = next((t for t in task_types if t["name"] == task_type), None)
    if not tt:
        return None, None

    # Filter models by tier
    free_ids = [m["id"] for m in free_models]
    go_ids = [m["id"] for m in go_models]

    # Compatibility filter by model_types when provided
    if task_model_types:
        def _compatible(mid, pool):
            row = next((m for m in pool if m.get("id") == mid), {})
            mts = row.get("model_types")
            if not mts:
                return True
            return bool(set(mts) & set(task_model_types))
        free_ids = [m for m in free_ids if _compatible(m, free_models)]
        go_ids = [m for m in go_ids if _compatible(m, go_models)]

    if allow_unscored is None:
        allow_unscored = False

    # Score all models (per-model priority: v2 models use priority_v2)
    scored = []
    for model_id in free_ids + go_ids:
        if _is_meta_model(model_id):
            continue
        priority = _model_priority(tt, model_id, livebench)
        if get_model_score(model_id, livebench, "overall") is None:
            continue
        score = get_model_score(model_id, livebench, priority)
        if score is None and not allow_unscored:
            continue
        tier = "free" if model_id in free_ids else "go"
        scored.append((model_id, tier, score))

    # Fallback to config defaults if no scores
    defaults = {
        "plan": ("mimo-v2.5-free", "mimo-v2.5-pro"),
        "generic": ("hy3-free", "hy3-preview"),
        "code": ("north-mini-code-free", "kimi-k2.7-code"),
        "issue-triage": ("deepseek-v4-flash-free", "deepseek-v4-flash"),
        "review": ("nemotron-3-ultra-free", "deepseek-v4-pro"),
        "ui-design": ("mimo-v2.5-free", "mimo-v2-omni"),
        "ui-testing": ("north-mini-code-free", "kimi-k2.7-code"),
        "api-testing": ("deepseek-v4-flash-free", "deepseek-v4-flash"),
        "docs": ("deepseek-v4-flash-free", "deepseek-v4-flash"),
        "debug": ("north-mini-code-free", "kimi-k2.7-code"),
        "mechanical-engineer": ("mimo-v2.5-free", "mimo-v2.5-pro"),
        "refactor": ("north-mini-code-free", "kimi-k2.7-code"),
        "security": ("nemotron-3-ultra-free", "deepseek-v4-pro"),
        "web-search": ("deepseek-v4-flash-free", "deepseek-v4-flash"),
        "small-model": ("deepseek-v4-flash-free", "deepseek-v4-flash"),
    }

    if not scored:
        return defaults.get(task_type, (None, None)) if allow_defaults else (None, None)

    # Sort by score descending (None last)
    scored.sort(key=lambda x: (x[2] is None, -(x[2] or 0)))

    if price_lookup is not None and threshold_pct is not None and cost_blend is not None:
        w_in, w_out = cost_blend
        free_scored = [
            (m, s, get_model_cost(m, price_lookup, w_in, w_out)["blended"])
            for m, t, s in scored
            if t == "free"
        ]
        go_scored = [
            (m, s, get_model_cost(m, price_lookup, w_in, w_out)["blended"])
            for m, t, s in scored
            if t == "go"
        ]
        best_free = _pick_cheapest_within_threshold(free_scored, threshold_pct)
        best_go = _pick_cheapest_within_threshold(go_scored, threshold_pct)
    else:
        best_free = next((m for m, t, _s in scored if t == "free"), None)
        best_go = next((m for m, t, _s in scored if t == "go"), None)

    # If no scored free/go found, try config defaults
    if not best_free and not best_go:
        return defaults.get(task_type, (None, None)) if allow_defaults else (None, None)

    return best_free, best_go


def get_best_zen_model_for_task(
    task_type: str,
    zen_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    task_types: list[dict[str, Any]],
    go_ids: set[str] | None = None,
) -> tuple[Any, Any, Any]:
    """Find best model across ALL Zen models (free + paid) for a task type.

    Returns (model_id, score, subscore_used) or (None, None, None).
    This is the overall best model available via the `opencode/` engine,
    used as the benchmark reference in recommendation and audit tables.
    Models that are only available via `opencode-go/` (Go) are excluded.
    """
    tt = next((t for t in task_types if t["name"] == task_type), None)
    if not tt:
        return None, None, None

    zen_ids = [m["id"] for m in zen_models]
    scored = []
    for model_id in zen_ids:
        # Exclude Go-only models from Best Zen consideration
        if go_ids and model_id in go_ids:
            continue
        priority = _model_priority(tt, model_id, livebench)
        score = get_model_score(model_id, livebench, priority)
        if score is not None:
            scored.append((model_id, score))

    if not scored:
        return None, None, None

    scored.sort(key=lambda x: x[1], reverse=True)
    best_id, best_score = scored[0]
    return best_id, best_score, tt.get("priority", "overall")


def score_all_zen_models(
    zen_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    task_types: list[dict[str, Any]],
    price_lookup: dict[str, dict[str, Any]] | None = None,
    cost_blend: tuple[float, float] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """Score every Zen model across all task types.

    Returns: {
        task_type_name: [
            {"model": id, "score": float, "source": str, "rank": int,
             "input_cost": float|None, "output_cost": float|None,
             "blended_cost": float|None, "value": float|None},
            ...
        ]
    }
    `value` is score per blended $/1M (None for free/unknown costs).
    """
    zen_ids = [m["id"] for m in zen_models]
    w_in, w_out = cost_blend or DEFAULT_COST_BLEND
    result = {}
    for tt in task_types:
        name = tt["name"]
        scored = []
        for model_id in zen_ids:
            priority = _model_priority(tt, model_id, livebench)
            score = get_model_score(model_id, livebench, priority)
            source = get_model_source(model_id, livebench)
            if score is not None:
                entry: dict[str, Any] = {
                    "model": model_id,
                    "score": score,
                    "source": source,
                }
                if price_lookup is not None:
                    cost = get_model_cost(model_id, price_lookup, w_in, w_out)
                    entry["input_cost"] = cost["input"]
                    entry["output_cost"] = cost["output"]
                    entry["blended_cost"] = cost["blended"]
                    entry["value"] = (
                        round(score / cost["blended"], 2)
                        if cost["blended"]
                        else None
                    )
                scored.append(entry)
        scored.sort(key=lambda x: x["score"], reverse=True)
        for i, entry in enumerate(scored, 1):
            entry["rank"] = i
        result[name] = scored
    return result


def apply_free_first_rule(
    best_free: str,
    best_go: str,
    livebench: dict[str, Any],
    priority: str,
    threshold_pct: float = 5.0,
    task_types: list[dict[str, Any]] | None = None,
    task_type: str | None = None,
) -> tuple[str, str]:
    """Apply free-first policy: if free within threshold% of paid, prefer free.

    When `task_types` and `task_type` are given, per-model priorities are
    used (v2 models get `priority_v2`); otherwise the single `priority`
    string is applied to both models.
    """
    if not best_free or not best_go:
        return best_free, best_go

    tt = None
    if task_types and task_type:
        tt = next((t for t in task_types if t["name"] == task_type), None)

    free_prio = _model_priority(tt, best_free, livebench) if tt else priority
    go_prio = _model_priority(tt, best_go, livebench) if tt else priority

    free_score = get_model_score(best_free, livebench, free_prio)
    go_score = get_model_score(best_go, livebench, go_prio)

    if free_score is not None and go_score is not None and go_score > 0:
        pct_diff = ((go_score - free_score) / go_score) * 100
        if pct_diff <= threshold_pct:
            return best_free, best_free  # Free is close enough, use it for both

    return best_free, best_go


# --- README Generation ---


# --- Coverage Checks ---
# Non-agentic catalog types have no LiveBench coding/reasoning/IF/vision row,
# so a missing score is expected rather than an audit finding. Decision models
# are deliberately excluded: they get v1 fallback scores from their own
# decision index (see config/model-scores.yaml).
NON_AGENTIC_TYPES = frozenset({
    "embedding", "image", "video", "realtime", "tts", "speech", "music",
    "transcription", "router",
})

TYPED_TASK_NAMES = frozenset({
    "tts", "speech", "embedding", "music", "decision", "router", "tool-call",
    "image", "video", "transcription",
})

# Stealth/limited-time models with no vendor scores and no pair of independent
# secondary sources. The maintenance prompt skips models without >=2 agreeing
# sources, so flagging them here only produces an unfixable audit task. Remove
# an id once a real score exists — get_model_source() then hides it anyway.
NO_BENCHMARK_MODELS = frozenset({"hungerg-free", "tidepool-alpha-free"})


def detect_coverage_issues(
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    price_lookup: dict[str, dict[str, Any]] | None = None,
    capability_map: dict[str, dict[str, Any]] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """Detect stale fallback entries and models missing scores entirely.

    Non-agentic catalog types and models in NO_BENCHMARK_MODELS are excluded
    from `missing_scores`: no LiveBench-style score can exist for them.

    Returns: {
        "stale_fallback": [{"model": str, "livebench_scores": {...}}],
        "missing_scores": [{"model": str, "tier": str}],
        "missing_prices": [{"model": str, "tier": str}],
        "missing_capabilities": [{"model": str, "tier": str}],
        "fallback_mismatch": [{"model": str, "fallback_vision": float,
            "signals": {"hf": str, "aa": str}, "suggested_vision": float}],
    }
    `missing_prices` lists paid models with no in/out pricing (unknown cost);
    free-tier models default to Free and are never listed there.
    `missing_capabilities` lists models with neither curated nor models.dev
    context/modality data (shown as unknown in the Models tab).
    `fallback_mismatch` is filled in by main() via
    detect_fallback_modality_mismatches() (HF tags + AA page must agree).
    """
    issues: dict[str, list[dict[str, Any]]] = {
        "stale_fallback": [],
        "missing_scores": [],
        "missing_prices": [],
        "missing_capabilities": [],
        "fallback_mismatch": [],
    }
    lb_models = _lb_models(livebench)
    fallback = _get_fallback_scores()

    # Normalise LiveBench model names for quick lookup (both legacy
    # normal form and canonical base so variant spellings match).
    lb_set = set()
    for k in lb_models:
        for k_norm in (_normalise_model_for_lookup(k), _canonical_model_base(k)):
            lb_set.add(k_norm)
            lb_set.update(_alias_source_keys(k_norm))

    # Check fallback entries that are now in LiveBench
    for name in fallback:
        norm = _normalise_model_for_lookup(name)
        if norm in lb_set or _canonical_model_base(name) in lb_set:
            lb_scores = {
                k: v
                for k, v in lb_models.items()
                if _normalise_model_for_lookup(k) == norm
            }
            issues["stale_fallback"].append(
                {
                    "model": name,
                    "livebench_scores": lb_scores.get(
                        norm, next(iter(lb_scores.values()), {})
                    ),
                }
            )

    # Check all OpenCode models for missing scores. The free and paid catalogs
    # overlap (a free id can be listed in both), so union them: a duplicate
    # entry would make the backup benchmark run twice for the same model.
    free_ids = {m["id"] for m in free_models}
    all_ids = {m["id"] for m in free_models} | {m["id"] for m in go_models}
    catalog = {m["id"]: m for m in [*free_models, *go_models]}

    def tier_label(model_id: str) -> str:
        if catalog.get(model_id, {}).get("console"):
            return "Partner"
        return "Free" if model_id in free_ids else "Go (Paid)"

    for model_id in sorted(all_ids):
        if _is_meta_model(model_id) or model_id in NO_BENCHMARK_MODELS:
            continue
        if catalog.get(model_id, {}).get("type") in NON_AGENTIC_TYPES:
            continue
        source = get_model_source(model_id, livebench)
        if source == "missing":
            issues["missing_scores"].append(
                {"model": model_id, "tier": tier_label(model_id)}
            )

    # Check paid models for missing in/out pricing
    if price_lookup is not None:
        for model_id in sorted({m["id"] for m in go_models} - free_ids):
            price_in, price_out = _lookup_price(model_id, price_lookup)
            if price_in is None or price_out is None:
                issues["missing_prices"].append(
                    {"model": model_id, "tier": tier_label(model_id)}
                )

    # Check all models for missing context/modality data
    if capability_map is not None:
        for model_id in sorted(all_ids):
            caps = capability_map.get(model_id, {})
            if caps.get("context") is None and not caps.get("modalities"):
                issues["missing_capabilities"].append(
                    {"model": model_id, "tier": tier_label(model_id)}
                )

    return issues


# --- Secondary-Source Fallback Verification ---
# LiveBench misses many OpenCode models, so static fallbacks in
# config/model-scores.yaml carry hand-written estimates that drift. The
# vision subscore is bimodal (TEXT_ONLY_VISION for text-only models,
# MULTIMODAL_VISION_BASELINE+ for vision encoders), so a modality
# cross-check catches the whole bug class without mapping numeric scales
# across harnesses (Terminal-Bench/SWE-bench raws must never be copied 1:1
# into LiveBench-scale slots).
# Open LLM Leaderboard was evaluated and rejected as the primary second
# source (archived, open-weights only, no API rows for proprietary Zen/Go
# IDs). Instead two independent live signals are required to flag: the
# Hugging Face model tags plus the Artificial Analysis model page. A single
# source never flags (corrections need >= 2 agreeing sources). BenchLM
# model pages and vendor blogs remain manual second sources for models
# without both signals (e.g. laguna, ling); extend SECONDARY_SOURCE_MAP as
# new AA slugs / HF repos are verified.
SECONDARY_SOURCE_TIMEOUT = 15
TEXT_ONLY_VISION = 5.0
MULTIMODAL_VISION_BASELINE = 40.0
# Fallback vision <= VISION_TEXT_ONLY_MAX claims text-only;
# >= VISION_MULTIMODAL_MIN claims a vision encoder.
VISION_TEXT_ONLY_MAX = 10.0
VISION_MULTIMODAL_MIN = 20.0

HF_API_MODEL_URL = "https://huggingface.co/api/models/{repo}"
AA_MODEL_URL = "https://artificialanalysis.ai/models/{slug}"

_HF_MULTIMODAL_TAGS = frozenset(
    {
        "multimodal",
        "vision-language",
        "image",
        "visual",
        "video-understanding",
        "audio",
    }
)

# Fallback key (lowercased, as in config/model-scores.yaml) ->
# (Artificial Analysis slug, Hugging Face repo). Both must exist: the check
# only flags when the two signals agree.
SECONDARY_SOURCE_MAP: dict[str, tuple[str, str]] = {
    "mimo-v2.5-pro": ("mimo-v2-5-pro", "XiaomiMiMo/MiMo-V2.5-Pro"),
    "mimo-v2.6-pro": ("mimo-v2-6-pro", "XiaomiMiMo/MiMo-V2.6-Pro-RL"),
    "longcat-2.0": ("longcat-2-0", "meituan-longcat/LongCat-2.0"),
}


def _hf_modality_from_api(data: object) -> str:
    """Classify an HF model API payload: text-only / multimodal / unknown."""
    if not isinstance(data, dict):
        return "unknown"
    tags: set[str] = set()
    raw_tags = data.get("tags")
    if isinstance(raw_tags, list):
        tags.update(str(t).lower() for t in raw_tags if isinstance(t, str))
    card = data.get("cardData")
    if isinstance(card, dict):
        raw_card = card.get("tags")
        if isinstance(raw_card, list):
            tags.update(str(t).lower() for t in raw_card if isinstance(t, str))
    if not tags:
        return "unknown"
    if tags & _HF_MULTIMODAL_TAGS:
        return "multimodal"
    if data.get("pipeline_tag") == "text-generation":
        return "text-only"
    return "unknown"


def fetch_hf_modality(
    hf_repo: str, timeout: int = SECONDARY_SOURCE_TIMEOUT
) -> str:
    """Fetch HF model tags and classify modality (unknown on any failure)."""
    try:
        req = Request(
            HF_API_MODEL_URL.format(repo=hf_repo),
            headers={"User-Agent": "opencode-maintenance/1.0"},
        )
        with urlopen(req, timeout=timeout) as resp:
            data = json.load(resp)
    except (URLError, HTTPError, json.JSONDecodeError, TimeoutError):
        return "unknown"
    return _hf_modality_from_api(data)


def _aa_modality_from_html(html: object) -> str:
    """Classify an AA model page modality from its FAQ/spec text."""
    if not isinstance(html, str) or not html:
        return "unknown"
    text = html.lower()
    if (
        "does not support image" in text
        or "only supports text input" in text
        or "only supports text" in text
    ):
        return "text-only"
    if "can process images" in text or "supports text, image" in text:
        return "multimodal"
    return "unknown"


def fetch_aa_modality(
    aa_slug: str, timeout: int = SECONDARY_SOURCE_TIMEOUT
) -> str:
    """Fetch an AA model page and classify modality (unknown if unreachable)."""
    html = fetch_text(AA_MODEL_URL.format(slug=aa_slug), timeout=timeout)
    if not html:
        return "unknown"
    return _aa_modality_from_html(html)


def detect_fallback_modality_mismatches(
    fallback_scores: dict[str, dict[str, float]] | None = None,
    hf_fetch: Callable[[str], str] | None = None,
    aa_fetch: Callable[[str], str] | None = None,
) -> list[dict[str, Any]]:
    """Flag fallback vision scores contradicted by both secondary sources.

    For each fallback entry present in SECONDARY_SOURCE_MAP, fetch the HF
    and AA modalities. A flag needs both to agree AND to contradict the
    fallback claim (vision >= VISION_MULTIMODAL_MIN while both say
    text-only, or vision <= VISION_TEXT_ONLY_MAX while both say
    multimodal). Unknown signals or disagreements never flag.
    Returns [{"model", "fallback_vision", "signals", "suggested_vision"}].
    Network failures yield "unknown" and never flag (fail-soft for the
    daily run and offline unit tests).
    """
    hf_fetch = hf_fetch or fetch_hf_modality
    aa_fetch = aa_fetch or fetch_aa_modality
    scores = fallback_scores if fallback_scores is not None else _get_fallback_scores()
    mismatches: list[dict[str, Any]] = []
    for key, entry in scores.items():
        norm = key.strip().lower()
        if norm not in SECONDARY_SOURCE_MAP:
            continue
        vision = entry.get("vision") if isinstance(entry, dict) else None
        if not isinstance(vision, (int, float)):
            continue
        aa_slug, hf_repo = SECONDARY_SOURCE_MAP[norm]
        hf_mod = hf_fetch(hf_repo)
        aa_mod = aa_fetch(aa_slug)
        if hf_mod == "unknown" or aa_mod == "unknown" or hf_mod != aa_mod:
            continue
        if hf_mod == "text-only" and vision >= VISION_MULTIMODAL_MIN:
            mismatches.append(
                {
                    "model": norm,
                    "fallback_vision": vision,
                    "signals": {"hf": hf_mod, "aa": aa_mod},
                    "suggested_vision": TEXT_ONLY_VISION,
                }
            )
        elif hf_mod == "multimodal" and vision <= VISION_TEXT_ONLY_MAX:
            mismatches.append(
                {
                    "model": norm,
                    "fallback_vision": vision,
                    "signals": {"hf": hf_mod, "aa": aa_mod},
                    "suggested_vision": MULTIMODAL_VISION_BASELINE,
                }
            )
    return mismatches


def generate_model_recommendation_table(
    task_types: list[dict[str, Any]],
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    livebench: dict[str, Any],
    threshold_pct: float,
    zen_models: list[dict[str, Any]] | None = None,
    price_lookup: dict[str, dict[str, Any]] | None = None,
    cost_blend: tuple[float, float] | None = None,
) -> str:
    """Generate the task-type model recommendation table.

    Columns: Task Type | Description | Best Zen | Best Free | Best Go
    Each cell shows "Model (score, in/out $/1M)". Tier picks use the blended
    cost selector: cheapest blended cost within threshold% of the top score.
    """
    models = _lb_models(livebench)
    snapshot_date = (
        livebench.get("_snapshot_date") if isinstance(livebench, dict) else None
    )
    source = livebench.get("_source") if isinstance(livebench, dict) else None
    v1_snapshot = (
        livebench.get("_v1_snapshot_date") if isinstance(livebench, dict) else None
    )
    v1_source = livebench.get("_v1_source") if isinstance(livebench, dict) else None

    # Count v2 vs v1 models
    v2_count = sum(1 for v in models.values() if _is_v2_entry(v))
    v1_count = len(models) - v2_count

    header_lines = [
        "## Model Recommendations by Task Type",
        "",
        "> Automatically updated by `opencode-maintenance` workflow.",
        f"> Last updated: **{datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}**.",
        f"> LiveBench data: **{len(models)} models scored** "
        f"({v2_count} v2, {v1_count} v1-only).",
    ]
    if snapshot_date:
        header_lines.append(f"> LiveBench v2 snapshot: **{snapshot_date}**.")
    if source:
        header_lines.append(f"> v2 Source: {source}")
    if v1_snapshot:
        header_lines.append(f"> LiveBench v1 fallback snapshot: **{v1_snapshot}**.")
    if v1_source:
        header_lines.append(f"> v1 Source: {v1_source}")
    w_in, w_out = cost_blend or DEFAULT_COST_BLEND
    header_lines.extend(
        [
            f"> Free-first threshold: **{threshold_pct}%**.",
            f"> Blended cost weights: **{w_in:.0%} in / {w_out:.0%} out** ($/1M).",
            "> Costs shown as in/out $/1M (Free = $0).",
            "",
            "| Task Type | Description | Best Zen | Best Free | Best Go |",
            "|-----------|-------------|----------|-----------|---------|",
        ]
    )
    lines = header_lines

    all_zen = zen_models or []
    go_ids = {m["id"] for m in go_models}
    try:
        reg_data = load_json(MODEL_REGISTRY_PATH)
        registry_urls = {
            k: v.get("url")
            for k, v in ((reg_data.get("models") or {}) if isinstance(reg_data, dict) else {}).items()
            if isinstance(v, dict) and v.get("url")
        }
    except (OSError, ValueError, TypeError):
        registry_urls = {}

    def _cell_cost(model_id: str | None) -> str | None:
        if not model_id or price_lookup is None:
            return None
        c = get_model_cost(model_id, price_lookup, w_in, w_out)
        if c["input"] is None and c["output"] is None:
            return None
        return format_cost_pair(c["input"], c["output"])

    def _cell_url(model_id: str | None) -> str | None:
        return registry_urls.get(_canonical_catalog_key(str(model_id or "")))

    for tt in task_types:
        name = tt["name"]
        label = tt.get("label", name)
        desc = tt.get("description", "")
        priority = tt.get("priority", "overall")

        best_free, best_go = get_best_models_for_task(
            name, free_models, go_models, livebench, task_types,
            price_lookup, (w_in, w_out), threshold_pct,
        )
        best_free, best_go = apply_free_first_rule(
            best_free, best_go, livebench, priority, threshold_pct,
            task_types=task_types, task_type=name,
        )

        # Best Zen model (overall best from all Zen models, excluding Go-only)
        zen_id, zen_score, _ = get_best_zen_model_for_task(
            name, all_zen, livebench, task_types, go_ids=go_ids
        )

        free_score = (
            get_model_score(best_free, livebench, _model_priority(tt, best_free, livebench))
            if best_free else None
        )
        go_score = (
            get_model_score(best_go, livebench, _model_priority(tt, best_go, livebench))
            if best_go else None
        )

        # Prefix model IDs for display
        zen_id_disp = _add_model_prefix(zen_id, engine="opencode") if zen_id else None
        best_free_disp = _add_model_prefix(best_free, engine="opencode") if best_free else None
        best_go_disp = _add_model_prefix(best_go, engine="opencode-go") if best_go else None

        # Highlight the winner based on free-first policy
        # Winner gets trophy emoji
        if best_free_disp and best_go_disp and best_free_disp == best_go_disp:
            # Same model (free model wins due to free-first rule)
            free_display = "\U0001f3c6 " + format_model_with_score(
                best_free_disp, free_score, cost=_cell_cost(best_free),
                url=_cell_url(best_free),
            )
            go_display = format_model_with_score(
                best_go_disp, go_score, cost=_cell_cost(best_go),
                url=_cell_url(best_go),
            )
        elif best_go and best_free:
            # Different models - go model wins (free wasn't within threshold)
            free_display = format_model_with_score(
                best_free_disp, free_score, cost=_cell_cost(best_free),
                url=_cell_url(best_free),
            )
            go_display = "\U0001f3c6 " + format_model_with_score(
                best_go_disp, go_score, cost=_cell_cost(best_go),
                url=_cell_url(best_go),
            )
        elif best_go:
            free_display = "\u2014"
            go_display = "\U0001f3c6 " + format_model_with_score(
                best_go_disp, go_score, cost=_cell_cost(best_go),
                url=_cell_url(best_go),
            )
        elif best_free:
            free_display = "\U0001f3c6 " + format_model_with_score(
                best_free_disp, free_score, cost=_cell_cost(best_free),
                url=_cell_url(best_free),
            )
            go_display = "\u2014"
        else:
            free_display = "\u2014"
            go_display = "\u2014"

        zen_display = format_model_with_score(
            zen_id_disp, zen_score, cost=_cell_cost(zen_id),
            url=_cell_url(zen_id),
        )

        lines.append(
            f"| `{name}` ({label}) | {desc} | {zen_display} | {free_display} | {go_display} |"
        )

    return "\n".join(lines)


def generate_score_reference_table(
    livebench: dict[str, Any],
    free_models: list[dict[str, Any]],
    go_models: list[dict[str, Any]],
    zen_models: list[dict[str, Any]] | None = None,
    task_types: list[dict[str, Any]] | None = None,
    price_lookup: dict[str, dict[str, Any]] | None = None,
    cost_blend: tuple[float, float] | None = None,
) -> str:
    """Generate the "Used score reference" tables from the v2 registry.

    Used models appear in a `model-config.json` chain or are reachable via
    an auto-* anchor; unused models are the remaining registry entries with
    the reason they were not selected. Scores come from dot/hyphen- and
    alias-normalised LiveBench/fallback/benchmark lookups, with a source
    icon on every row.
    """
    _ = zen_models, task_types  # kept for API compatibility
    try:
        reg_data = load_json(MODEL_REGISTRY_PATH)
        registry_models = (reg_data.get("models") or {}) if isinstance(reg_data, dict) else {}
    except (OSError, ValueError, TypeError):
        registry_models = {}
    if registry_models:
        all_model_ids = sorted(
            [m for m in registry_models if not _is_meta_model(m)],
            key=lambda x: (x.split("-")[0], x),
        )
    else:
        all_model_ids = sorted(
            set([m["id"] for m in free_models] + [m["id"] for m in go_models]),
            key=lambda x: (x.split("/")[-1].split("-")[0], x),
        )
    w_in, w_out = cost_blend or DEFAULT_COST_BLEND

    # Build chain-position and auto-* anchor maps from model-config.json.
    chain_map: dict[str, list[str]] = {}
    anchor_map: dict[str, set[str]] = {}
    protocol_map: dict[str, str] = {}
    try:
        cfg = load_json(MODEL_CONFIG_PATH)
        for tt_name, entry in (cfg.get("task-types") or {}).items():
            anchor = TASK_TO_AUTO_ANCHOR.get(tt_name, "auto-rosetta")
            for pos, item in enumerate(entry.get("ranked") or [], 1):
                mid = item.get("model") if isinstance(item, dict) else item
                if mid:
                    chain_map.setdefault(mid, []).append(f"{tt_name}#{pos}")
                    anchor_map.setdefault(mid, set()).add(anchor)
        protocol_map = cfg.get("protocol") or {}
    except (OSError, ValueError, TypeError):
        chain_map, anchor_map, protocol_map = {}, {}, {}

    # Origin metadata (declared model type / API), not just the resulting
    # missing endpoint. Used to explain why a model never enters a chain.
    api_origin: dict[str, str] = {}
    for path, key in ((ZEN_MODELS_PATH, "all"), (GO_MODELS_PATH, "data")):
        try:
            data = load_json(path)
            rows = (data.get(key) or []) if isinstance(data, dict) else []
        except (OSError, ValueError, TypeError):
            rows = []
        for r in rows:
            if isinstance(r, dict) and r.get("id"):
                typ = r.get("type")
                api = r.get("recommended_api")
                if typ or api:
                    api_origin[_canonical_catalog_key(str(r["id"]))] = (
                        f"type={typ}, api={api}" if typ and api else f"type={typ or api}"
                    )

    def _unused_cause(mid: str, variants: list[dict[str, Any]]) -> str:
        if _is_meta_model(mid):
            return "virtual/meta router (separate table)"
        proto = protocol_map.get(mid)
        if proto in ("systemone", "decisions"):
            return f"non-routable protocol ({proto}; requires refine step)"
        types = sorted({
            str(t)
            for v in variants
            for t in (v.get("model_types") or [])
            if str(t) in NON_AGENTIC_TYPES or str(t) in ("tool-call", "decision", "router")
        })
        if types:
            return f"non-chat model type ({', '.join(types)})"
        declared = api_origin.get(mid)
        if declared:
            return f"non-chat catalog API ({declared})"
        if get_model_source(mid, livebench) == "missing":
            return "no score (LiveBench / fallback / benchmark)"
        return "partner model without custom chat route in this Console inventory"

    lines = [
        "",
        "### Used score reference",
        "",
        f"> Token costs ($/1M, blended {w_in:.0%} in / {w_out:.0%} out). `—` means unknown.",
        "> Score source icons: ✅ LiveBench v2/v1, 📋 static fallback, 🧪 backup benchmark, ❌ missing.",
        "",
        "#### Used models",
        "",
        (
            "| Model Family | Model Name | Protocol | Provider | Score source | Overall | Coding | "
            "Reasoning | Vision | Instruction Following | Task Chains | In $/1M | Out $/1M | "
            "Blended $/1M | Costs by provider | Auto-* models |"
        ),
        (
            "|-------------|------------|----------|----------|--------------|---------|--------|"
            "-----------|--------|----------------------|-----------|---------|----------|--------------|"
            "-------------------|---------------|"
        ),
    ]

    used_ids = [m for m in all_model_ids if m in chain_map or anchor_map.get(m)]
    unused_ids = [m for m in all_model_ids if m not in set(used_ids)]

    def _row(model_id: str, extra_cell: str) -> str | None:
        reg = registry_models.get(model_id, {}) or {}
        variants = reg.get("variants") or []
        tier = "Free" if any(v.get("free") for v in variants) else "Paid"
        providers_list = ", ".join(sorted({v.get("provider") for v in variants if v.get("provider")}))
        v = next((v for v in variants if v.get("cost") is not None and not v.get("free")), None)
        if v is None:
            v = next((v for v in variants if v.get("cost") is not None), None)
        if v is not None:
            cost = {"input": v.get("input_cost"), "output": v.get("output_cost"), "blended": v.get("cost")}
        else:
            cost = get_model_cost(model_id, price_lookup, w_in, w_out)
        in_c = f"${cost['input']:g}" if cost["input"] is not None else "—"
        if cost["input"] == 0.0 and cost["output"] == 0.0:
            in_c = out_c = blend_c = "Free"
        else:
            out_c = f"${cost['output']:g}" if cost["output"] is not None else "—"
            blend_c = f"${cost['blended']:g}" if cost["blended"] else "—"

        ov = get_model_score(model_id, livebench, "overall")
        cd = get_model_score(model_id, livebench, "coding")
        re_s = get_model_score(model_id, livebench, "reasoning")
        vs = get_model_score(model_id, livebench, "vision")
        if_ = get_model_score(model_id, livebench, "instruction_following")
        src = get_model_source(model_id, livebench)
        src_cell = SCORE_SOURCE_ICONS.get(src, SCORE_SOURCE_ICONS["missing"])
        family = model_id.split("-")[0]
        raw_name = reg.get("name") or model_id
        if "/" in raw_name or ":" in raw_name:
            base = raw_name.split("/")[-1].split(":")[0]
            display_name = " ".join(w.capitalize() for w in base.replace("-", " ").split())
        else:
            display_name = raw_name
        source_provider = providers_list or ("opencode" if tier == "Free" else "opencode-go")
        protocol = protocol_map.get(model_id) or "chat"
        prov_costs = []
        for pv in sorted(variants, key=lambda x: str(x.get("provider") or "")):
            p = pv.get("provider") or "—"
            ic = pv.get("input_cost")
            oc = pv.get("output_cost")
            bc = pv.get("cost")
            if ic == 0.0 and oc == 0.0:
                prov_costs.append(f"{p}: Free")
            else:
                in_s = f"${ic:g}" if ic is not None else "—"
                out_s = f"${oc:g}" if oc is not None else "—"
                blend_s = f"${bc:g}" if bc else "—"
                prov_costs.append(f"{p}: {in_s}/{out_s} ({blend_s})")
        costs_by_provider = ", ".join(prov_costs) if prov_costs else "—"
        url = reg.get("url")
        name_cell = f"[{display_name}]({url})" if url else display_name
        return (
            f"| {family} | {name_cell} | {protocol} | {source_provider} | {src_cell} | "
            + f"{ov if ov is not None else '—'} | {cd if cd is not None else '—'} | "
            + f"{re_s if re_s is not None else '—'} | {vs if vs is not None else '—'} | "
            + f"{if_ if if_ is not None else '—'} | {', '.join(chain_map.get(model_id, [])) or '—'} | "
            + f"{in_c} | {out_c} | {blend_c} | {costs_by_provider} | {extra_cell} |"
        )

    for model_id in used_ids:
        anchors = ", ".join(sorted(anchor_map.get(model_id, set()))) or "—"
        row = _row(model_id, anchors)
        if row:
            lines.append(row)

    lines.extend([
        "",
        "#### Unused models",
        "",
        (
            "| Model Family | Model Name | Protocol | Provider | Score source | Overall | Coding | "
            "Reasoning | Vision | Instruction Following | Task Chains | In $/1M | Out $/1M | "
            "Blended $/1M | Costs by provider | Cause of non-use |"
        ),
        (
            "|-------------|------------|----------|----------|--------------|---------|--------|"
            "-----------|--------|----------------------|-----------|---------|----------|--------------|"
            "-------------------|------------------|"
        ),
    ])
    for model_id in unused_ids:
        reg = registry_models.get(model_id, {}) or {}
        cause = _unused_cause(model_id, reg.get("variants") or [])
        row = _row(model_id, cause)
        if row:
            lines.append(row)

    # Separate table for virtual/meta router models: one row per clean
    # registry variant (catalog rows can repeat the provider prefix).
    # Published for runtime dispatch, never ranked, scored or benchmarked.
    meta_rows: list[tuple[str, str, str, str, bool, Any, Any, Any]] = []
    seen_meta: set[tuple[str, str]] = set()
    for mid, entry in sorted(registry_models.items()):
        if not _is_meta_model(mid):
            continue
        entry = entry or {}
        for v in entry.get("variants") or []:
            provider = str(v.get("provider") or "—")
            ref = str(v.get("model") or mid)
            # Skip double-prefixed catalog artifacts (`provider/provider/...`).
            if ref.startswith(f"{provider}/{provider}/"):
                continue
            if (provider, ref) in seen_meta:
                continue
            seen_meta.add((provider, ref))
            meta_rows.append((
                mid, entry.get("name") or mid, provider, ref, bool(v.get("free")),
                v.get("input_cost"), v.get("output_cost"), v.get("cost"),
            ))
    if meta_rows:
        lines.extend([
            "",
            "### Virtual / Meta Router Models",
            "",
            "> Routing anchors and free-model routers — excluded from rankings and benchmarks.",
            "",
            "| Canonical Id | Name | Provider | Variant Ref | Free | In $/1M | Out $/1M | Blended $/1M |",
            "|--------------|------|----------|-------------|------|---------|----------|--------------|",
        ])
        for mid, name, provider, ref, free, ic, oc, bc in sorted(meta_rows, key=lambda r: (r[0], r[2], r[3])):
            in_c = f"${ic:g}" if ic is not None else "—"
            out_c = f"${oc:g}" if oc is not None else "—"
            blend_c = "Free" if bc == 0 else (f"${bc:g}" if bc is not None else "—")
            if ic == 0.0 and oc == 0.0:
                in_c = out_c = blend_c = "Free"
            meta_url = (registry_models.get(mid) or {}).get("url")
            name_cell = f"[{name}]({meta_url})" if meta_url else name
            lines.append(
                f"| {mid} | {name_cell} | {provider} | {ref} | "
                + f"{'yes' if free else 'no'} | {in_c} | {out_c} | {blend_c} |"
            )

    return "\n".join(lines)


def generate_provider_table(catalog: dict[str, Any] | None) -> str:
    """Markdown provider table generated from the provider catalog."""
    providers = (catalog or {}).get("providers") or {}
    rows = (catalog or {}).get("models") or []
    lines = [
        "# Provider Catalog",
        "",
        "> Automatically updated by the `opencode-maintenance` workflow from",
        "> `data/model-registry-v2.json` (the sole inventory: one entry per",
        "> canonical model with every provider variant). Do not edit by hand.",
        "",
        "| Provider | Class | Models | Free variants | Cheapest paid $/1M |",
        "|----------|-------|--------|---------------|--------------------|",
    ]
    for slug in sorted(providers):
        info = providers[slug] if isinstance(providers[slug], dict) else {}
        own = [r for r in rows if isinstance(r, dict) and r.get("provider") == slug]
        free = sum(1 for r in own if r.get("class") == "free" or r.get("free") is True)
        paid = [
            r["blended_cost"]
            for r in own
            if isinstance(r.get("blended_cost"), (int, float)) and r["blended_cost"] > 0
        ]
        cheapest = f"${min(paid):g}" if paid else "—"
        lines.append(
            f"| `{slug}` | {info.get('class') or '—'} | {len(own)} | {free} | {cheapest} |"
        )
    return "\n".join(lines)


def update_docs(
    model_table: str,
    score_table: str,
    catalog: dict[str, Any] | None,
) -> bool:
    """Write the generated model/provider tables to docs/*.md."""
    print("-> Updating docs/ tables...")
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    models_doc = (
        "# Model Recommendations by Task Type\n\n"
        "> Automatically updated by the `opencode-maintenance` workflow from\n"
        "> `data/model-config.json` and LiveBench. Do not edit by hand.\n\n"
        f"{model_table}\n\n{score_table}\n"
    )
    _ = MODELS_DOC_PATH.write_text(models_doc, encoding="utf-8")
    _ = PROVIDERS_DOC_PATH.write_text(generate_provider_table(catalog) + "\n", encoding="utf-8")
    print(f"  v {MODELS_DOC_PATH.relative_to(ROOT)} + {PROVIDERS_DOC_PATH.relative_to(ROOT)} updated")
    return True


README_RECOMMENDATIONS_SECTION = """## Model Recommendations by Task Type

> Automatically updated by the `opencode-maintenance` workflow.

The generated tables live in their own files:

- [Model recommendations by task type](./docs/models.md) — the best Zen,
  free and Go pick per task, with LiveBench score and blended cost.
- [Provider catalog](./docs/providers.md) — every provider the routing model
  knows, its class and the models it serves.
"""

README_V2_SECTION = """## Provider-model v2

Two published files carry the whole routing contract:

- **Tasks** (`data/model-config.json` `task-types.<name>`) — `go`/`free`
  picks, the `think` hint, task meta (`label`, `description`,
  `jev_criteria`), and the rankings (`go_ranked`, `free_ranked`,
  provider-agnostic `ranked`). The v2 task view — each task's ordered
  canonical model ids — is derived from `ranked` at runtime.
- **Inventory** (`data/model-registry-v2.json`) — every model once, with
  its free/non-free provider **variants** and their costs. This is the
  sole inventory file; v1 chain consumers flatten the variants into
  provider rows at runtime.

At selection time the runtime (action, plugin, OpenChamber models preview)
prefers the v2 resolution: it resolves task → canonical model ids →
variants, ordering the variants by the `free-first` / `go-first`
preference, then cost, and on equal cost+score it picks the engine
provider (`opencode` / `opencode-go`) over an external one. When v2 has no
usable variant (provider unreachable, latched, over budget), the reader
falls back to the v1 task entries. Both artifacts are written by the same
maintenance run.
"""


def update_readme(model_table: str | None = None, score_table: str | None = None) -> bool:
    """Keep README short: a v2 section plus links to the generated tables.

    The tables themselves are written by `update_docs` to `docs/models.md`
    and `docs/providers.md`; when an older README still embeds them this
    replaces the whole section body with the links block.
    """
    print("-> Updating README.md...")

    if README_PATH.exists():
        content = README_PATH.read_text(encoding="utf-8")
    else:
        content = "# Opencode Modelselect\n\n"

    marker = "## Model Recommendations by Task Type"
    if marker in content:
        before, _, after_marker = content.partition(marker)
        next_header = re.search(r"\n(?=## )", after_marker)
        after = after_marker[next_header.start() :] if next_header else ""
        content = before + README_RECOMMENDATIONS_SECTION + after
    else:
        content = content.rstrip() + "\n\n" + README_RECOMMENDATIONS_SECTION

    if "## Provider-model v2" not in content:
        anchor = content.find(marker)
        if anchor >= 0:
            content = content[:anchor] + README_V2_SECTION + "\n" + content[anchor:]
        else:
            content = content.rstrip() + "\n\n" + README_V2_SECTION

    _ = README_PATH.write_text(content, encoding="utf-8")
    print("  v README.md updated")
    return True


# --- Main ---
def main() -> None:
    print("=" * 60)
    print("OpenCode Maintenance - Model Recommendations & Config Update")
    print("=" * 60)

    # Load config
    task_types_cfg = load_yaml(TASK_TYPES_PATH)
    task_types = task_types_cfg.get("task_types") or []
    threshold_pct = task_types_cfg.get("free_first_threshold_pct") or 5
    cost_blend = _resolve_cost_blend(task_types_cfg)

    # 1. Fetch model catalogs
    free_models, go_models = fetch_opencode_models()

    # 1b. Live Console inventory + models.dev registry. The Console is the
    # source for console-connected providers (partners included); models.dev
    # fills capability and price gaps. Both fail soft.
    providers_cfg = load_yaml(PROVIDERS_CONFIG_PATH)
    console_token = (
        os.environ.get("OPENCODE_CONSOLE_TOKEN")
        or os.environ.get("OPENCODE_API_KEY")
        or ""
    ).strip()
    console_inventory = fetch_console_inventory(console_token, providers_cfg)
    models_dev = fetch_models_dev()
    model_pages = fetch_model_pages()

    # 1c. Candidate universe: union of the public Zen/Go catalogs and every
    # active Console model (Zen, Go and partner providers). Partner rows are
    # provider-scoped refs; their endpoint is the Console custom route.
    zen_data_obj = load_json(ZEN_MODELS_PATH) if ZEN_MODELS_PATH.exists() else {}
    all_zen_models = zen_data_obj.get("all", [])
    (
        all_zen_models,
        engine_free_models,
        go_models,
        partner_models,
    ) = merge_console_candidates(
        all_zen_models, free_models, go_models, console_inventory, models_dev
    )
    free_ids = {m["id"] for m in engine_free_models}
    free_tier = list(engine_free_models)
    for m in partner_models:
        if m.get("free") and m["id"] not in free_ids:
            free_ids.add(m["id"])
            free_tier.append(m)
    # Paid tier: every remaining candidate (Go, paid Zen, paid partner). The
    # historical `go` entry is the paid pick; Go rows come first so a model
    # served by both engines keeps its Go endpoint.
    paid_tier: list[dict[str, Any]] = []
    seen_paid: set[str] = set()
    for m in [*go_models, *all_zen_models, *partner_models]:
        mid = str(m.get("id") or "")
        if not mid or mid in free_ids or mid in seen_paid:
            continue
        seen_paid.add(mid)
        paid_tier.append(m)
    go_ids = {m["id"] for m in go_models}
    print(
        f"  v Candidates: {len(all_zen_models)} Zen, {len(go_models)} Go, "
        f"{len(partner_models)} partner row(s) -> "
        f"{len(free_tier)} free + {len(paid_tier)} paid"
    )

    # 2. Fetch LiveBench scores
    livebench = fetch_livebench()

    # 2b. Backup benchmark for free models still missing score data.
    # Last resort only: runs the tiny task battery against the OpenCode Zen
    # endpoint when LiveBench, static fallback, and secondary sources all
    # miss. Only engine rows are served there (partner refs are not).
    # Fail-soft: never aborts the maintenance run.
    print("-> Running backup benchmark for unscored free models (if needed)...")
    try:
        import benchmark_models as _bm

        _bm.run_backup(
            [m for m in free_tier if not m.get("console")],
            go_models,
            livebench,
            max_models=5,
        )
    except Exception as e:  # noqa: BLE001
        print(f"  w Backup benchmark skipped: {e}")

    # 3. Generate recommendations
    print("-> Computing recommendations...")

    # In/out token costs ($/1M) from Zen + Go pricing; Go-only ids resolve
    # via the Go docs page, canonical-base fallback, or Nx scaling. Partner
    # rows carry the Console cost under their provider-scoped ref.
    price_lookup = _build_price_lookup(all_zen_models, free_ids, paid_tier)
    print(
        f"  v Pricing: {sum(1 for v in price_lookup.values() if v['input'] is not None)} "
        f"model(s) with costs, blend {cost_blend[0]:.0%} in / {cost_blend[1]:.0%} out"
    )

    # 5. Update README + generated docs (README links; tables in docs/).
    # The provider table needs the catalog from 5c, so the docs write runs
    # after it.
    _ = update_readme()

    # 5b. Resolve per-model capabilities (context + modalities) for the
    # config rows: curated table first, models.dev fills the gaps.
    print("-> Resolving model capabilities...")
    curated_caps = load_curated_capabilities()
    capability_ids = list(dict.fromkeys(
        [m["id"] for m in free_tier] + [m["id"] for m in paid_tier]
    ))
    capability_map = build_capability_map(
        capability_ids, models_dev, curated_caps,
        [*free_tier, *paid_tier],
    )
    known = sum(1 for v in capability_map.values() if v["source"] != "unknown")
    print(f"  v capabilities: {known}/{len(capability_map)} known "
          f"({sum(1 for v in capability_map.values() if v['source'] == 'curated')} curated)")

    # 5c. Provider catalog: one key-agnostic row per (provider, model) with
    # cost, context and media. Console providers are discovered through the
    # Console model list API with the workflow's own token; enabled flags,
    # quota and budgets stay out (each consumer resolves them with its own key).
    print("-> Building provider catalog...")
    # Previous inventory for the console-outage reuse path comes from the
    # published registry (the flat catalog file is no longer published).
    previous_registry = (
        load_json(MODEL_REGISTRY_PATH) if MODEL_REGISTRY_PATH.exists() else None
    )
    previous_catalog = _catalog_from_registry(previous_registry)
    catalog = build_provider_catalog(
        free_tier, go_models, all_zen_models, price_lookup, cost_blend,
        capability_map, models_dev, providers_cfg, console_inventory,
        previous_catalog,
    )

    # 5d. Provider-model v2 registry: one entry per model with its
    # free/non-free provider variants and costs, built from the same catalog
    # rows. This is the sole published inventory; v1 chain consumers flatten
    # it into catalog rows at runtime (core/catalog.js).
    print("-> Building provider-model v2 registry...")
    registry = build_model_registry(catalog, livebench, model_pages=model_pages)
    registry_updated = write_model_registry(registry)

    # Generate both docs tables now that the registry carries description URLs.
    model_table = generate_model_recommendation_table(
        task_types, free_tier, paid_tier, livebench, threshold_pct,
        zen_models=all_zen_models,
        price_lookup=price_lookup, cost_blend=cost_blend,
    )
    score_table = generate_score_reference_table(
        livebench, free_tier, paid_tier,
        zen_models=all_zen_models, task_types=task_types,
        price_lookup=price_lookup, cost_blend=cost_blend,
    )

    # 5e. Generated docs: README keeps the links, docs/*.md carry the tables
    # (the provider table is built from the catalog written just above).
    update_docs(model_table, score_table, catalog)

    # 6. Recompute the central model config and write it directly — the
    # workflow commits it, so the new models immediately become the target.
    # `config_updated` reports whether the models actually changed this run.
    config_updated = generate_model_config(
        free_tier, paid_tier, livebench, task_types, threshold_pct, go_ids,
        price_lookup, cost_blend, capability_map, catalog, registry,
    )

    # Task meta for Jev refinement rides inside each model-config entry
    # (step 6 above); no standalone task-types file is published.

    save_json(
        AUDIT_RESULTS_PATH,
        {
            "timestamp": datetime.now(UTC).isoformat(),
            "livebench_snapshot": livebench.get("_snapshot_date")
            if isinstance(livebench, dict)
            else None,
            "livebench_source": livebench.get("_source")
            if isinstance(livebench, dict)
            else None,
            "livebench_v1_snapshot": livebench.get("_v1_snapshot_date")
            if isinstance(livebench, dict)
            else None,
            "livebench_v1_source": livebench.get("_v1_source")
            if isinstance(livebench, dict)
            else None,
            "livebench_models": len(_lb_models(livebench)),
            "free_models": len(free_tier),
            "go_models": len(paid_tier),
            "partner_models": len(partner_models),
            "cost_blend": {
                "input_weight": cost_blend[0],
                "output_weight": cost_blend[1],
            },
            "pricing_source": ZEN_PRICING_URL,
            "model_config": {
                "updated": config_updated,
                "timestamp": datetime.now(UTC).isoformat(),
                "livebench_snapshot": livebench.get("_snapshot_date")
                if isinstance(livebench, dict)
                else None,
            },
            "provider_catalog": {
                "rows": len(catalog.get("models") or []),
                "providers": sorted((catalog.get("providers") or {}).keys()),
                "console": bool(console_inventory),
            },
            "model_registry": {
                "updated": registry_updated,
                "schema_version": MODEL_SCHEMA_VERSION,
                "models": len(registry.get("models") or {}),
            },
        },
    )

    # 7. Detect coverage issues (stale fallback, missing scores/prices)
    print("-> Checking model coverage...")
    coverage = detect_coverage_issues(
        free_tier, paid_tier, livebench, price_lookup, capability_map
    )
    # 7b. Secondary-source vision check (HF tags + AA pages, both must agree
    # to flag; fail-soft offline). Numeric coding/IF/reasoning raws stay
    # manual: vendor harnesses differ from LiveBench scale and must never
    # auto-map.
    print("-> Verifying fallback vision against secondary sources...")
    try:
        modality_flags = detect_fallback_modality_mismatches()
    except (URLError, HTTPError, TimeoutError, ValueError) as e:
        print(f"  w Secondary-source check skipped: {e}")
        modality_flags = []
    coverage["fallback_mismatch"] = modality_flags
    save_json(COVERAGE_ISSUES_PATH, coverage)
    if coverage.get("stale_fallback"):
        for m in coverage["stale_fallback"]:
            print(f"  w Stale fallback: {m['model']} is now in LiveBench")
    if coverage.get("missing_scores"):
        for m in coverage["missing_scores"]:
            print(f"  x Missing scores: {m['model']} ({m['tier']})")
    if coverage.get("missing_prices"):
        for m in coverage["missing_prices"]:
            print(f"  w Missing prices: {m['model']} ({m['tier']}) — cost unknown")
    if coverage.get("missing_capabilities"):
        for m in coverage["missing_capabilities"]:
            print(f"  w Missing capabilities: {m['model']} ({m['tier']}) — context/modalities unknown")
    if coverage.get("fallback_mismatch"):
        for m in coverage["fallback_mismatch"]:
            print(f"  w Vision mismatch: {m['model']} fallback={m['fallback_vision']} suggested={m['suggested_vision']} (hf={m['signals']['hf']}, aa={m['signals']['aa']})")
    if not coverage.get("stale_fallback") and not coverage.get("missing_scores") and not coverage.get("fallback_mismatch"):
        print("  v All models have scores, no stale fallback entries")


    print("=" * 60)
    print("Maintenance complete")
    print(f"  LiveBench models: {len(_lb_models(livebench))}")
    if isinstance(livebench, dict) and livebench.get("_snapshot_date"):
        print(f"  LiveBench snapshot: {livebench['_snapshot_date']}")
    print(f"  README updated: {README_PATH}")
    print(f"  Audit data: {AUDIT_RESULTS_PATH}")
    print(f"  Model config: {MODEL_CONFIG_PATH}")
    print(f"  Model registry (sole inventory): {MODEL_REGISTRY_PATH}"
          f" ({len(registry.get('models') or {})} models,"
          f" {len(catalog.get('models') or [])} provider rows)")
    if config_updated:
        print(f"  ! Model config changed — {MODEL_CONFIG_PATH} updated (committed by the workflow)")
    print("=" * 60)

    # Coverage gaps are expected data, not a failure: they are saved to
    # data/coverage_issues.json and surfaced via the maintenance issue.
    # Always exit 0 so the step stays green.


if __name__ == "__main__":
    main()
