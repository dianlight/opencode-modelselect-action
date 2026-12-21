#!/usr/bin/env python3
"""Validator for recorder proposal issues and owner approvals."""

import hashlib
import json
import math
import re
import sys

import yaml

MARKER = "<!-- modelselect-recorder-proposal:v1 -->"
FIELDS = ("coding", "instruction_following", "overall", "reasoning", "vision")
REF_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")
APPROVE_RE = re.compile(r"^/approve recorder [0-9a-f]{64}$")


def extract_yaml_block(body):
    if not isinstance(body, str):
        return None
    m = re.search(r"^```yaml\s*\n(.*?)^```", body, re.MULTILINE | re.DOTALL)
    if not m:
        return None
    return m.group(1)


def hash_proposal(yaml_text):
    return hashlib.sha256(yaml_text.encode("utf-8")).hexdigest()


def _parse_ref(body):
    m = re.search(r"Ref:\s*`([^`]*)`", body)
    if not m:
        return None
    return m.group(1)




def _parse_notes(yaml_text):
    notes = []
    for line in yaml_text.splitlines():
        s = line.strip()
        if s.startswith("# note:"):
            notes.append(s[len("# note:"):].strip())
    return notes

def _to_number(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
            return None
        return v
    if isinstance(v, str):
        if v.strip() != v or v == "":
            return None
        try:
            if "." in v or "e" in v.lower():
                f = float(v)
            else:
                f = float(v)
        except ValueError:
            return None
        if math.isnan(f) or math.isinf(f):
            return None
        if "." not in v and "e" not in v.lower():
            try:
                return int(v)
            except ValueError:
                return None
        return f
    return None


def render_pr_body(ref, fields, issue_number, notes):
    lines = []
    lines.append(f"Proposal for `{ref}`")
    lines.append("")
    lines.append(f"Source issue: #{issue_number}")
    lines.append("")
    lines.append("PROVISIONAL — usage-derived, requires secondary-source citation before promotion into ranking")
    lines.append("")
    lines.append("Fields:")
    for f in FIELDS:
        lines.append(f"- {f}: {fields[f]}")
    lines.append("")
    lines.append("- [ ] Add LiveBench-scale source citation")
    if notes:
        lines.append("")
        lines.append("Notes:")
        for n in (notes if isinstance(notes, list) else [notes]):
            lines.append(f"- {n}")
    return "\n".join(lines) + "\n"


def validate(payload):
    issue_body = payload.get("issue_body")
    comment_body = payload.get("comment_body")
    author_association = payload.get("author_association")
    labels = payload.get("labels") or []
    is_pull_request = payload.get("is_pull_request")
    issue_state = payload.get("issue_state")
    issue_number = payload.get("issue_number")

    def reject(reason):
        return {"ok": False, "reason": reason, "ref": None, "fields": {}, "yaml": None, "pr_body": None}

    if not isinstance(issue_body, str) or MARKER not in issue_body:
        return reject("marker missing")
    if is_pull_request is not False:
        return reject("not an issue")
    if issue_state != "open":
        return reject("issue closed")
    if not isinstance(labels, list):
        return reject("label missing")
    if "recorder-proposal" not in labels:
        return reject("label missing")
    if author_association != "OWNER":
        return reject("not owner")

    approved_sha = None
    if isinstance(comment_body, str):
        stripped = comment_body.strip()
        cm = APPROVE_RE.match(stripped)
        if cm:
            approved_sha = stripped.split()[-1]
    if approved_sha is None:
        return reject("comment mismatch")

    yaml_text = extract_yaml_block(issue_body)
    if yaml_text is None:
        return reject("yaml missing")

    current_hash = hash_proposal(yaml_text)
    if approved_sha != current_hash:
        return reject("hash mismatch")

    try:
        parsed = yaml.safe_load(yaml_text)
    except (yaml.YAMLError, ValueError):
        return reject("yaml invalid")
    if not isinstance(parsed, dict):
        return reject("yaml invalid")

    model_scores = parsed.get("model_scores")
    if not isinstance(model_scores, dict) or len(model_scores) != 1:
        return reject("yaml invalid")
    ref = next(iter(model_scores))
    if not REF_RE.match(ref):
        return reject("ref invalid")

    meta_ref = _parse_ref(issue_body)
    if meta_ref is not None and meta_ref != ref:
        return reject("ref mismatch")

    entry = model_scores.get(ref)
    if not isinstance(entry, dict):
        return reject("yaml invalid")

    if not set(FIELDS).issubset(entry.keys()):
        return reject("field missing")
    if set(entry.keys()) != set(FIELDS):
        return reject("extra field")

    fields = {}
    for f in FIELDS:
        v = _to_number(entry.get(f))
        if v is None:
            return reject("field non-numeric")
        if not (0 <= v <= 100):
            return reject("field out of range")
        fields[f] = v

    notes = _parse_notes(yaml_text)
    pr_body = render_pr_body(ref, fields, issue_number, notes)
    return {"ok": True, "reason": "", "ref": ref, "fields": fields, "yaml": yaml_text, "pr_body": pr_body}


def main():
    data = json.load(sys.stdin)
    result = validate(data)
    print(json.dumps(result))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
