"""Enable Console models that are free but disabled.

Reads the live Console model list through the same REST endpoint the
maintenance script uses (``/console/api/v1/models``) and enables every model
that is both *available* (the provider still serves it) and *free* (zero
price or a ``-free``/``:free`` id) but currently *disabled* for the
workspace. Writes happen through the Console MCP tool ``set_model_enabled``
on ``/console/mcp``; that path needs a Console OAuth token, so a failure to
reach or authenticate against MCP is reported and leaves the run intact
(fail-soft), exactly like the Console inventory fetch in the maintenance
script.

Usage::

    python scripts/enable_free_models.py            # dry run by default
    python scripts/enable_free_models.py --apply    # actually enable
    OPENCODE_API_KEY=... python scripts/enable_free_models.py --apply
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import opencode_maintenance as m  # noqa: E402


def _norm_name(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", str(value or "").lower()).strip("-")


def _free_disabled_models(payload: dict) -> list[dict[str, str]]:
    """Return free+available+disabled model rows from the Console REST list.

    Each row carries the REST provider identity (``provider_id``, ``provider_key``,
    ``provider_name``) plus the model identity. The REST provider id is NOT the
    Console MCP connection id (``conn_...``) required by ``set_model_enabled``,
    so callers must resolve it via ``resolve_mcp_provider_id`` before writing.
    """
    out: list[dict[str, str]] = []
    if not isinstance(payload, dict):
        return out
    for _key, provider in payload.items():
        if not isinstance(provider, dict):
            continue
        pid = str(provider.get("id") or _key)
        provider_name = str(provider.get("name") or pid)
        models = provider.get("models")
        if isinstance(models, dict):
            items = list(models.items())
        elif isinstance(models, list):
            items = [(str(x.get("id") or ""), x) for x in models if isinstance(x, dict)]
        else:
            items = []
        for model_id, model in items:
            if not isinstance(model, dict):
                continue
            mid = str(model.get("id") or model_id)
            if not mid:
                continue
            if model.get("enabled") is True:
                continue
            if model.get("available") is False:
                continue
            prices = {
                "input": m._parse_price_value(
                    (model.get("pricing") or {}).get("input")
                    if isinstance(model.get("pricing"), dict)
                    else None
                ),
                "output": m._parse_price_value(
                    (model.get("pricing") or {}).get("output")
                    if isinstance(model.get("pricing"), dict)
                    else None
                ),
            }
            # Console REST model entries publish native `cost`, not `pricing`.
            if prices["input"] is None and prices["output"] is None:
                native = m._native_pricing(model)
                if isinstance(native, dict):
                    prices = {
                        "input": m._parse_price_value(native.get("input")),
                        "output": m._parse_price_value(native.get("output")),
                    }
            if not m._is_free_price(prices, mid):
                continue
            out.append(
                {
                    "provider_id": pid,
                    "provider_key": str(_key),
                    "provider_name": provider_name,
                    "model_id": mid,
                    "model_name": str(model.get("name") or mid),
                }
            )
    return out


def _provider_aliases(provider: dict[str, str]) -> set[str]:
    aliases: set[str] = set()
    for raw in (
        provider.get("provider_id"),
        provider.get("provider_key"),
        provider.get("provider_name"),
    ):
        value = str(raw or "").strip()
        if not value:
            continue
        aliases.add(value.lower())
        norm = _norm_name(value)
        if norm:
            aliases.add(norm)
        # Console REST names are workspace-qualified ("Personal / OpenCode").
        tail = value.split("/")[-1].strip()
        if tail and tail != value:
            aliases.add(tail.lower())
            tail_norm = _norm_name(tail)
            if tail_norm:
                aliases.add(tail_norm)
    return aliases


def _mcp_provider_lookup(providers: list[dict] | None) -> dict[str, object]:
    by_id: dict[str, str] = {}
    by_name: dict[str, str] = {}
    builtins: list[dict[str, str]] = []
    for provider in providers or []:
        if not isinstance(provider, dict):
            continue
        pid = str(provider.get("id") or "").strip()
        if not pid:
            continue
        by_id[pid] = pid
        by_id[pid.lower()] = pid
        name = str(provider.get("name") or "")
        norm = _norm_name(name)
        if norm:
            by_name.setdefault(norm, pid)
            by_name.setdefault(norm.replace("-", ""), pid)
        if provider.get("built_in"):
            builtins.append({"id": pid, "name": name, "norm": norm})
    return {"by_id": by_id, "by_name": by_name, "builtins": builtins}


def resolve_mcp_provider_id(provider: dict[str, str], mcp_providers: list[dict] | None) -> str | None:
    """Resolve a REST provider row to a Console MCP provider connection id.

    Console MCP tools (``set_model_enabled``/``set_models_enabled``) require a
    ``provider_id`` that starts with ``conn_``. The Console REST model list uses
    different provider ids (e.g. built-in ``opencode``), so we resolve by
    matching against the MCP provider list.
    """
    lookup = _mcp_provider_lookup(mcp_providers)
    by_id = lookup["by_id"]
    by_name = lookup["by_name"]
    builtins = lookup["builtins"]

    raw_pid = str(provider.get("provider_id") or "").strip()
    if raw_pid.startswith("conn_"):
        return raw_pid
    if raw_pid and raw_pid in by_id:
        resolved = str(by_id[raw_pid])
        if resolved.startswith("conn_"):
            return resolved
    if raw_pid and raw_pid.lower() in by_id:
        resolved = str(by_id[raw_pid.lower()])
        if resolved.startswith("conn_"):
            return resolved

    aliases = _provider_aliases(provider)
    for alias in aliases:
        if alias in by_id and str(by_id[alias]).startswith("conn_"):
            return str(by_id[alias])
        norm = _norm_name(alias)
        if norm and norm in by_name:
            return str(by_name[norm])
        compact = norm.replace("-", "")
        if compact and compact in by_name:
            return str(by_name[compact])

    # Built-in engine providers (opencode / opencode-go) are surfaced by REST
    # under stable ids but MCP exposes them as conn_... connections.
    alias_norms = {_norm_name(a) for a in aliases}
    alias_norms.discard("")
    if alias_norms & {"opencode", "opencode-zen", "zen", "opencode-go", "go"}:
        want_go = bool(alias_norms & {"opencode-go", "go"})
        for builtin in builtins:
            norm = str(builtin.get("norm") or "")
            name = str(builtin.get("name") or "").lower()
            is_go = "go" in norm.split("-") or " go" in f" {name} "
            if want_go and is_go:
                return str(builtin["id"])
            if not want_go and ("opencode" in norm or "zen" in norm) and not is_go:
                return str(builtin["id"])
        # Fall back to the single built-in provider when unambiguous.
        if len(builtins) == 1:
            return str(builtins[0]["id"])

    return None


def _write_github_output(name: str, value: str) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    if not path:
        return
    with open(path, "a", encoding="utf-8") as fh:
        fh.write(f"{name}={value}\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Actually enable models (default: dry run)")
    parser.add_argument("--dry-run", dest="dry_run", action="store_true", help="Alias for the default dry-run mode")
    args = parser.parse_args()

    token = (os.environ.get("OPENCODE_CONSOLE_TOKEN") or os.environ.get("OPENCODE_API_KEY") or "").strip()
    if not token:
        print("  x No console token (OPENCODE_CONSOLE_TOKEN / OPENCODE_API_KEY) - nothing to do")
        _write_github_output("fallback_needed", "false")
        return 0

    print("-> Fetching Console model list...")
    payload = m.fetch_json(m.CONSOLE_MODELS_API_URL, timeout=25, headers={"authorization": f"Bearer {token}"})
    if not isinstance(payload, dict):
        print("  x Console model list unavailable - aborting")
        _write_github_output("fallback_needed", "false")
        return 0

    candidates = _free_disabled_models(payload)
    print(f"  v Found {len(candidates)} free model(s) that are available but disabled")
    for c in candidates:
        print(f"     - {c['provider_id']}: {c['model_id']} ({c['model_name']})")
    _write_github_output("candidate_count", str(len(candidates)))

    if not candidates:
        _write_github_output("fallback_needed", "false")
        return 0
    if args.dry_run or not args.apply:
        print("  i Dry run - no changes applied (pass --apply to enable)")
        _write_github_output("fallback_needed", "false")
        return 0

    # Attempt to enable through the Console MCP tool. This requires the token
    # to carry MCP tool-call rights; on failure we report and request fallback.
    try:
        client = m.ConsoleClient(token)
        client.initialize()
    except m.ConsoleError as exc:
        print(f"  x Console MCP unavailable ({exc}) - cannot enable; leaving models disabled")
        print("  i Fallback needed: dispatch OpenChamber enable-free-models workflow")
        _write_github_output("fallback_needed", "true")
        _write_github_output("fallback_reason", "console-mcp-unavailable")
        return 0

    # Resolve REST provider ids to MCP connection ids (conn_...). The REST
    # model list uses stable/built-in ids like "opencode", while
    # set_model_enabled requires an MCP provider connection id.
    try:
        mcp_providers = client.call("list_providers", {})
        if isinstance(mcp_providers, dict):
            mcp_providers = mcp_providers.get("items") or mcp_providers.get("providers") or []
        if not isinstance(mcp_providers, list):
            mcp_providers = []
    except m.ConsoleError as exc:
        print(f"  x Console MCP provider lookup failed ({exc}) - cannot map provider ids")
        print("  i Fallback needed: dispatch OpenChamber enable-free-models workflow")
        _write_github_output("fallback_needed", "true")
        _write_github_output("fallback_reason", "console-mcp-provider-lookup-failed")
        return 0

    enabled = 0
    failed = 0
    for c in candidates:
        rest_pid = c["provider_id"]
        mid = c["model_id"]
        mcp_pid = resolve_mcp_provider_id(c, mcp_providers)
        if not mcp_pid or not str(mcp_pid).startswith("conn_"):
            print(
                f"  x Cannot resolve MCP connection id for provider {rest_pid!r} "
                f"(model {mid}); skipping"
            )
            failed += 1
            continue
        try:
            result = client.call(
                "set_model_enabled",
                {"provider_id": mcp_pid, "model_id": mid, "enabled": True},
            )
            print(f"  v Enabled {rest_pid}/{mid} via {mcp_pid}: {result}")
            enabled += 1
        except m.ConsoleError as exc:
            print(f"  x Failed to enable {rest_pid}/{mid} via {mcp_pid}: {exc}")
            failed += 1
    print(f"  Summary: enabled={enabled} failed={failed} total={len(candidates)}")
    _write_github_output("enabled_count", str(enabled))
    _write_github_output("failed_count", str(failed))
    # If everything failed (and there were candidates), request fallback too.
    fallback = enabled == 0 and failed > 0
    _write_github_output("fallback_needed", "true" if fallback else "false")
    if fallback:
        _write_github_output("fallback_reason", "console-mcp-enable-failed")
        print("  i Fallback needed: dispatch OpenChamber enable-free-models workflow")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
