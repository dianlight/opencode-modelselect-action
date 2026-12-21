import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import apply_recorder_proposal as arp  # noqa: E402


def base_config(extra=""):
    return "model_scores:\n  foo:\n    coding: 1.0\n    instruction_following: 2.0\n    overall: 3.0\n    reasoning: 4.0\n    vision: 5.0\n" + extra


class TestApply(unittest.TestCase):
    def _run_cli(self, args):
        return subprocess.run([sys.executable, str(ROOT / "scripts" / "apply_recorder_proposal.py"), *args],
                             capture_output=True, text=True)

    def test_insertion(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            rc = arp.apply("bar", {"coding": 10, "instruction_following": 20, "overall": 30, "reasoning": 40, "vision": 50}, str(p))
            self.assertEqual(rc[0], 0)
            text = p.read_text()
            self.assertIn("  bar:\n", text)
            self.assertIn("    coding: 10\n", text)

    def test_comment_preservation(self):
        cfg = "# header comment\nmodel_scores:\n  foo:\n    coding: 1.0  # keep\n"
        # need valid structure? Our validator only checks key presence + existing refs. Use minimal.
        cfg = "model_scores:\n  foo:\n    coding: 1.0\n# trailing comment\n"
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(cfg)
            rc = arp.apply("bar", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 0)
            text = p.read_text()
            self.assertIn("# trailing comment", text)

    def test_duplicate_ref(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            rc = arp.apply("foo", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 1)

    def test_duplicate_free_variant(self):
        cfg = "model_scores:\n  foo-free:\n    coding: 1.0\n"
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(cfg)
            rc = arp.apply("foo", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 1)

    def test_out_of_range(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            rc = arp.apply("bar", {"coding": 101, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 1)

    def test_missing_key(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text("other: 1\n")
            rc = arp.apply("bar", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 1)

    def test_idempotence_guard(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            arp.apply("bar", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            rc = arp.apply("bar", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            self.assertEqual(rc[0], 1)

    def test_exact_indentation(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            arp.apply("bar", {"coding": 1, "instruction_following": 2, "overall": 3, "reasoning": 4, "vision": 5}, str(p))
            text = p.read_text()
            self.assertIn("  bar:\n", text)
            self.assertIn("    coding: 1\n", text)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "cfg.yaml"
            p.write_text(base_config())
            r = self._run_cli(["--ref", "baz", "--coding", "1", "--instruction-following", "2", "--overall", "3", "--reasoning", "4", "--vision", "5", "--config", str(p)])
            self.assertEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
