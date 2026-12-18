import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

spec = importlib.util.spec_from_file_location("enable_free_models", ROOT / "scripts" / "enable_free_models.py")
efm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(efm)



class FreeDisabledDetectionTest(unittest.TestCase):
    def _payload(self):
        return {
            "opencode": {
                "id": "opencode",
                "name": "Personal / OpenCode",
                "models": {
                    "beam-free": {"id": "beam-free", "name": "Beam Free", "enabled": False, "available": True,
                                  "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}}},
                    "paid": {"id": "paid", "name": "Paid", "enabled": False, "available": True,
                             "cost": {"text": {"input": {"price": 1.0}, "output": {"price": 2.0}}}},
                    "unavail": {"id": "unavail", "name": "U", "enabled": False, "available": False,
                                "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}}},
                    "on": {"id": "on", "name": "On", "enabled": True, "available": True,
                           "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}}},
                },
            },
            "console-openrouter": {
                "id": "console-openrouter",
                "name": "Personal / OpenRouter",
                "models": {"foo:free": {"id": "foo:free", "name": "Foo Free", "enabled": False, "available": True}},
            },
        }

    def test_detects_free_available_disabled_only(self):
        cands = efm._free_disabled_models(self._payload())
        ids = {c[1] for c in cands}
        self.assertEqual(ids, {"beam-free", "foo:free"})

    def test_empty_payload(self):
        self.assertEqual(efm._free_disabled_models({}), [])
        self.assertEqual(efm._free_disabled_models(None), [])


if __name__ == "__main__":
    unittest.main()
