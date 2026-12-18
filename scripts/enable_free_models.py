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
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import opencode_maintenance as m  # noqa: E402


def _free_disabled_models(payload: dict) -> list[tuple[str, str, str]]:
    """Return (provider_id, model_id, name) for free+available+disabled rows."""
    out: list[tuple[str, str, str]] = []
    if not isinstance(payload, dict):
        return out
    for _key, provider in payload.items():
        if not isinstance(provider, dict):
            continue
        pid = str(provider.get("id") or _key)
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
            out.append((pid, mid, str(model.get("name") or mid)))
    return out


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
    for pid, mid, name in candidates:
        print(f"     - {pid}: {mid} ({name})")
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

    enabled = 0
    failed = 0
    for pid, mid, name in candidates:
        try:
            result = client.call("set_model_enabled", {"provider_id": pid, "model_id": mid, "enabled": True})
            print(f"  v Enabled {pid}/{mid}: {result}")
            enabled += 1
        except m.ConsoleError as exc:
            print(f"  x Failed to enable {pid}/{mid}: {exc}")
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
