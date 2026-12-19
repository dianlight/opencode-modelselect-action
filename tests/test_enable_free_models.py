import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

spec = importlib.util.spec_from_file_location(
    "enable_free_models", ROOT / "scripts" / "enable_free_models.py"
)
efm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(efm)


class FreeDisabledDetectionTest(unittest.TestCase):
    def _payload(self):
        return {
            "opencode": {
                "id": "opencode",
                "name": "Personal / OpenCode",
                "models": {
                    "beam-free": {
                        "id": "beam-free",
                        "name": "Beam Free",
                        "enabled": False,
                        "available": True,
                        "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}},
                    },
                    "paid": {
                        "id": "paid",
                        "name": "Paid",
                        "enabled": False,
                        "available": True,
                        "cost": {"text": {"input": {"price": 1.0}, "output": {"price": 2.0}}},
                    },
                    "unavail": {
                        "id": "unavail",
                        "name": "U",
                        "enabled": False,
                        "available": False,
                        "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}},
                    },
                    "on": {
                        "id": "on",
                        "name": "On",
                        "enabled": True,
                        "available": True,
                        "cost": {"text": {"input": {"price": 0}, "output": {"price": 0}}},
                    },
                },
            },
            "console-openrouter": {
                "id": "console-openrouter",
                "name": "Personal / OpenRouter",
                "models": {
                    "foo:free": {
                        "id": "foo:free",
                        "name": "Foo Free",
                        "enabled": False,
                        "available": True,
                    }
                },
            },
        }

    def test_detects_free_available_disabled_only(self):
        cands = efm._free_disabled_models(self._payload())
        self.assertEqual({c["model_id"] for c in cands}, {"beam-free", "foo:free"})
        beam = next(c for c in cands if c["model_id"] == "beam-free")
        self.assertEqual(beam["provider_id"], "opencode")
        self.assertEqual(beam["provider_name"], "Personal / OpenCode")

    def test_empty_payload(self):
        self.assertEqual(efm._free_disabled_models({}), [])
        self.assertEqual(efm._free_disabled_models(None), [])


class ResolveMcpProviderIdTest(unittest.TestCase):
    MCP_PROVIDERS = [
        {
            "id": "conn_opencode_zen",
            "name": "OpenCode",
            "built_in": True,
            "enabled": True,
            "model_count": 10,
            "enabled_model_count": 3,
        },
        {
            "id": "conn_go",
            "name": "OpenCode Go",
            "built_in": True,
            "enabled": True,
            "model_count": 5,
            "enabled_model_count": 1,
        },
        {
            "id": "conn_openrouter",
            "name": "OpenRouter",
            "built_in": False,
            "enabled": True,
            "model_count": 20,
            "enabled_model_count": 2,
        },
    ]

    def test_conn_id_passthrough(self):
        provider = {"provider_id": "conn_openrouter", "provider_name": "OpenRouter"}
        self.assertEqual(efm.resolve_mcp_provider_id(provider, self.MCP_PROVIDERS), "conn_openrouter")

    def test_builtin_opencode_resolves_to_conn(self):
        provider = {
            "provider_id": "opencode",
            "provider_key": "opencode",
            "provider_name": "Personal / OpenCode",
        }
        self.assertEqual(efm.resolve_mcp_provider_id(provider, self.MCP_PROVIDERS), "conn_opencode_zen")

    def test_builtin_go_resolves_to_go_conn(self):
        provider = {
            "provider_id": "opencode-go",
            "provider_key": "opencode-go",
            "provider_name": "Personal / OpenCode Go",
        }
        self.assertEqual(efm.resolve_mcp_provider_id(provider, self.MCP_PROVIDERS), "conn_go")

    def test_name_match_resolves_external_provider(self):
        provider = {
            "provider_id": "console-openrouter",
            "provider_key": "console-openrouter",
            "provider_name": "Personal / OpenRouter",
        }
        self.assertEqual(efm.resolve_mcp_provider_id(provider, self.MCP_PROVIDERS), "conn_openrouter")

    def test_unknown_provider_returns_none(self):
        provider = {
            "provider_id": "mystery",
            "provider_key": "mystery",
            "provider_name": "Personal / Mystery",
        }
        self.assertIsNone(efm.resolve_mcp_provider_id(provider, self.MCP_PROVIDERS))

    def test_empty_mcp_provider_list_returns_none(self):
        provider = {"provider_id": "opencode", "provider_name": "Personal / OpenCode"}
        self.assertIsNone(efm.resolve_mcp_provider_id(provider, []))


if __name__ == "__main__":
    unittest.main()
