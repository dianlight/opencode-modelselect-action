import hashlib
import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import recorder_proposal as rp  # noqa: E402

MARKER = "<!-- modelselect-recorder-proposal:v1 -->"


def make_body(ref="openai/gpt-4"):
    fields = {"coding": 80, "instruction_following": 70, "overall": 75, "reasoning": 60, "vision": 50}
    lines = ["model_scores:", f"  {ref}:"]
    for k in ["coding", "instruction_following", "overall", "reasoning", "vision"]:
        lines.append(f"    {k}: {fields[k]}")
    y = "\n".join(lines) + "\n"
    h = hashlib.sha256(y.encode()).hexdigest()
    parts = [MARKER, f"Ref: `{ref}`", "Recorded: 2026-01-01T00:00:00Z", "Session: s1",
             f"proposal-sha256: {h}", "", "```yaml", y.rstrip("\n"), "```"]
    return "\n".join(parts) + "\n", y, h


class TestExtract(unittest.TestCase):
    def test_extract_preserves(self):
        body, y, h = make_body()
        self.assertEqual(rp.extract_yaml_block(body), y)


class TestHash(unittest.TestCase):
    def test_hash(self):
        y = "a: 1\n"
        self.assertEqual(rp.hash_proposal(y), hashlib.sha256(y.encode()).hexdigest())


class TestHappy(unittest.TestCase):
    def test_happy(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 42})
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["ref"], "openai/gpt-4")
        self.assertIn("PROVISIONAL", r["pr_body"])
        self.assertIn("#42", r["pr_body"])


class Rejections(unittest.TestCase):
    def test_marker_missing(self):
        body, y, h = make_body()
        body = body.replace(MARKER, "")
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "marker missing")

    def test_not_issue(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": True, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "not an issue")

    def test_closed(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "closed", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "issue closed")

    def test_label_missing(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": [],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "label missing")

    def test_not_owner(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "MEMBER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "not owner")

    def test_comment_mismatch(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": "/approve recorder deadbeef",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "comment mismatch")

    def test_hash_mismatch(self):
        body, y, h = make_body()
        r = rp.validate({"issue_body": body, "comment_body": "/approve recorder " + "a" * 64,
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "hash mismatch")

    def test_yaml_missing(self):
        body = MARKER + "\nRef: `x`\n"
        r = rp.validate({"issue_body": body, "comment_body": "/approve recorder " + "a" * 64,
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "yaml missing")

    def test_ref_invalid(self):
        body, y, h = make_body(ref="bad ref!")
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "ref invalid")

    def test_ref_non_string(self):
        body, y, h = make_body(ref=123)
        r = rp.validate({"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "ref invalid")

    def test_field_missing(self):
        body, y, h = make_body()
        body2 = body.replace("    vision: 50\n", "")
        newy = rp.extract_yaml_block(body2)
        newh = rp.hash_proposal(newy)
        body2 = body2.replace(h, newh)
        r = rp.validate({"issue_body": body2, "comment_body": f"/approve recorder {newh}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "field missing")

    def test_extra_field(self):
        body, y, h = make_body()
        body2 = body.replace("    vision: 50\n", "    vision: 50\n    extra: 10\n")
        newy = rp.extract_yaml_block(body2)
        newh = rp.hash_proposal(newy)
        body2 = body2.replace(h, newh)
        r = rp.validate({"issue_body": body2, "comment_body": f"/approve recorder {newh}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "extra field")

    def test_non_numeric(self):
        body, y, h = make_body()
        body2 = body.replace("    coding: 80\n", "    coding: high\n")
        newy = rp.extract_yaml_block(body2)
        newh = rp.hash_proposal(newy)
        body2 = body2.replace(h, newh)
        r = rp.validate({"issue_body": body2, "comment_body": f"/approve recorder {newh}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "field non-numeric")

    def test_out_of_range(self):
        body, y, h = make_body()
        body2 = body.replace("    coding: 80\n", "    coding: 150\n")
        newy = rp.extract_yaml_block(body2)
        newh = rp.hash_proposal(newy)
        body2 = body2.replace(h, newh)
        r = rp.validate({"issue_body": body2, "comment_body": f"/approve recorder {newh}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1})
        self.assertFalse(r["ok"])
        self.assertEqual(r["reason"], "field out of range")


class TestCLI(unittest.TestCase):
    def test_cli_ok(self):
        body, y, h = make_body()
        payload = {"issue_body": body, "comment_body": f"/approve recorder {h}",
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1}
        p = subprocess.run([sys.executable, str(ROOT / "scripts" / "recorder_proposal.py")],
                           input=json.dumps(payload), capture_output=True, text=True)
        self.assertEqual(p.returncode, 0)

    def test_cli_reject(self):
        body, y, h = make_body()
        payload = {"issue_body": body, "comment_body": "/approve recorder " + "0" * 64,
            "author_association": "OWNER", "labels": ["recorder-proposal"],
            "is_pull_request": False, "issue_state": "open", "issue_number": 1}
        p = subprocess.run([sys.executable, str(ROOT / "scripts" / "recorder_proposal.py")],
                           input=json.dumps(payload), capture_output=True, text=True)
        self.assertEqual(p.returncode, 1)


if __name__ == "__main__":
    unittest.main()
