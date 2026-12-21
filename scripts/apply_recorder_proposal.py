#!/usr/bin/env python3
"""Insert a provisional model_scores entry into a YAML config file.

Plain-text insertion (no YAML re-serialization) so comments and formatting
are preserved.
"""

import argparse
import re
import sys


FIELDS = ("coding", "instruction_following", "overall", "reasoning", "vision")
SCORE_NAMES = ("coding", "instruction-following", "overall", "reasoning", "vision")


def _score_arg(value, name):
    try:
        # allow ints/floats
        if isinstance(value, str):
            f = float(value)
        else:
            f = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number")
    if f != f or f in (float("inf"), float("-inf")):  # nan/inf
        raise ValueError(f"{name} must be a number")
    if not (0 <= f <= 100):
        raise ValueError(f"{name} out of range")
    # preserve int form when integral
    if f == int(f) and "." not in str(value):
        return int(f)
    # keep as given numeric
    return f


def parse_args(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--ref", required=True)
    p.add_argument("--coding", required=True)
    p.add_argument("--instruction-following", required=True, dest="instruction_following")
    p.add_argument("--overall", required=True)
    p.add_argument("--reasoning", required=True)
    p.add_argument("--vision", required=True)
    p.add_argument("--config", required=True)
    return p.parse_args(argv)


def apply(ref, scores, config_path):
    with open(config_path, encoding="utf-8") as fh:
        lines = fh.read().splitlines(keepends=True)

    # find model_scores: key at top level (no leading whitespace)
    ms_idx = None
    for i, line in enumerate(lines):
        if re.match(r"^model_scores:\s*$", line.rstrip("\n").rstrip("\r")):
            ms_idx = i
            break
    if ms_idx is None:
        # also accept model_scores: with trailing content? spec says key absent -> fail
        # try looser: line starts with model_scores:
        for i, line in enumerate(lines):
            if re.match(r"^model_scores:", line.rstrip("\n").rstrip("\r")):
                ms_idx = i
                break
    if ms_idx is None:
        return (1, "model_scores key missing")

    # validate scores range
    for k, v in scores.items():
        if not (0 <= v <= 100):
            return (1, f"{k} out of range")
    # collect existing refs (2-space indented keys directly under model_scores)
    existing = set()
    i = ms_idx + 1
    while i < len(lines):
        line = lines[i]
        if line.strip() == "":
            i += 1
            continue
        # top-level key? (no indent) ends block
        if not line.startswith(" ") and not line.startswith("\t"):
            break
        m = re.match(r"^  ([^:\s]+):", line)
        if m:
            existing.add(m.group(1))
        # deeper indent continues
        i += 1

    # check ref and its -free variant
    to_check = {ref}
    if ref.endswith("-free"):
        to_check.add(ref[:-5])  # base without -free? spec: ref or its -free variant
    else:
        to_check.add(ref + "-free")
    for v in to_check:
        if v in existing:
            return (1, f"duplicate ref: {v}")

    # build entry block
    def fmt(v):
        if isinstance(v, bool):
            return str(v).lower()
        if isinstance(v, float) and v == int(v):
            # keep one decimal? scores may be int; keep as given
            pass
        return v

    coding = scores["coding"]
    if_val = scores["instruction_following"]
    overall = scores["overall"]
    reasoning = scores["reasoning"]
    vision = scores["vision"]

    block = []
    block.append(f"  {ref}:\n")
    block.append(f"    coding: {coding}\n")
    block.append(f"    instruction_following: {if_val}\n")
    block.append(f"    overall: {overall}\n")
    block.append(f"    reasoning: {reasoning}\n")
    block.append(f"    vision: {vision}\n")

    # insert directly after model_scores: line
    new_lines = lines[:ms_idx + 1] + block + lines[ms_idx + 1:]
    with open(config_path, "w", encoding="utf-8") as fh:
        fh.writelines(new_lines)
    return (0, "ok")


def main(argv=None):
    args = parse_args(argv)
    # validate scores
    score_map = {
        "coding": args.coding,
        "instruction_following": args.instruction_following,
        "overall": args.overall,
        "reasoning": args.reasoning,
        "vision": args.vision,
    }
    scores = {}
    for name, raw in score_map.items():
        try:
            v = _score_arg(raw, name)
        except ValueError as e:
            print(str(e), file=sys.stderr)
            return 1
        scores[name] = v

    code, msg = apply(args.ref, scores, args.config)
    if code != 0:
        print(msg, file=sys.stderr)
        return code
    return 0


if __name__ == "__main__":
    sys.exit(main())
