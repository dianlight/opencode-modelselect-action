# Model Recommendations by Task Type

> Automatically updated by the `opencode-maintenance` workflow from
> `data/model-config.json` and LiveBench. Do not edit by hand.

## Model Recommendations by Task Type

> Automatically updated by `opencode-maintenance` workflow.
> Last updated: **2026-12-16 10:37 UTC**.
> LiveBench data: **363 models scored** (48 v2, 315 v1-only).
> LiveBench v2 snapshot: **2026-11-06**.
> v2 Source: https://livebench.ai/data/20261106/table.csv
> LiveBench v1 fallback snapshot: **2026_06_25**.
> v1 Source: https://livebench.ai/table_2026_06_25.csv
> Free-first threshold: **5%**.
> Blended cost weights: **75% in / 25% out** ($/1M).
> Costs shown as in/out $/1M (Free = $0).

| Task Type | Description | Best Zen | Best Free | Best Go |
|-----------|-------------|----------|-----------|---------|
| `plan` (Plan) | Planning, architecture decisions, task decomposition | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `issue-triage` (Issue Triage) | Triage, label, categorize, route issues | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `review` (Review) | Review PRs, pull requests, diffs | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `ui-design` (UI Design) | UI design, components, layouts, mockups | `opencode/deepseek-v4.1-flash-free` (79.8, Free) | `opencode/deepseek-v4.1-flash-free` (79.8, Free) | 🏆 `opencode-go/hy4` (84.0, $0.834/$2.501) |
| `ui-testing` (UI Testing) | Playwright, Cypress, E2E, frontend tests | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `api-testing` (API Testing) | API testing, integration tests, OpenAPI, Postman | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `docs` (Docs) | Documentation, READMEs, changelogs, docstrings | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `debug` (Debug) | Debugging, reproductions, crash and exception triage | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `refactor` (Refactor) | Refactoring, cleanup, tech-debt reduction | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `security` (Security) | Security review, vulnerabilities, hardening | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `code` (Code) | Code generation, implementation, features | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | `opencode/deepseek-v4.1-flash-free` (80.4, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `mechanical-engineer` (Mechanical Engineer) | Mechanical engineering, calculations, CAD, thermodynamics, materials | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `web-search` (Web Search) | Ricerche approfondite sul web, sintesi multi-fonte | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `generic` (Generic) | General Q&A, explanations, analysis, everything else | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `small-model` (Small Model) | Lightweight utility tasks: commit messages, session titles/renames, summaries | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |


### LiveBench Score Reference

> Token costs ($/1M, blended 75% in / 25% out). Value = Overall ÷ Blended $/1M (higher = better value).
> Value shows `—` when it cannot be computed: Free models cost $0
> (value would be infinite), and paid models with unknown pricing
> (`—` in the cost columns) have no divisor.

| Model | Tier | Source | Best For | Overall | Coding | Reasoning | Vision | Instruction Following | In $/1M | Out $/1M | Blended $/1M | Value |
|-------|------|--------|----------|---------|--------|-----------|--------|----------------------|---------|----------|--------------|-------|
| `amazon-ergo-1.0` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 63.9 | 84.4 | 87.7 | 70.2 | — | $1.1 | $3.3 | $1.65 | 38.7 |
| `beam-contributor` | Free | 📋 Fallback | Triage, Docs | 56.5 | 58.0 | 76.0 | 5.0 | 79.6 | Free | Free | Free | — |
| `bge-m3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.01 | $0 | $0.0075 | — |
| `big-pickle` | Free | 📋 Fallback | UITest, APITest | 61.5 | 67.0 | 61.5 | 8.0 | 60.0 | Free | Free | Free | — |
| `claude-fable-5` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.7 | 61.6 | 86.7 | 73.5 | 67.8 | $10 | $50 | $20 | 3.8 |
| `claude-fable-5-1` | Go (Paid) | 📋 Fallback | UITest, APITest | 78.6 | 81.0 | 74.9 | 76.1 | 73.3 | $10 | $50 | $20 | 3.9 |
| `claude-fable-5-2` | Go (Paid) | 📋 Fallback | Plan, Review | 93.3 | 92.4 | 93.7 | 87.6 | 87.7 | $8 | $40 | $16 | 5.8 |
| `claude-haiku-4-5` | Go (Paid) | ✅ LiveBench | UITest, APITest | 43.0 | 48.9 | 41.9 | 37.8 | 41.1 | $1 | $5 | $2 | 21.5 |
| `claude-haiku-5-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 75.6 | 91.4 | 82.4 | 60.0 | 75.0 | $0.1 | $0.5 | $0.2 | 378.0 |
| `claude-opus-4-5` | Go (Paid) | ✅ LiveBench | UITest, APITest | 57.0 | 69.4 | 54.9 | 62.3 | 50.6 | $5 | $25 | $10 | 5.7 |
| `claude-opus-4-6` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.1 | 60.7 | 84.9 | 66.5 | 70.7 | $5 | $25 | $10 | 7.5 |
| `claude-opus-4-7` | Go (Paid) | ✅ LiveBench | Plan, Review | 74.7 | 70.3 | 83.6 | 60.3 | 64.7 | $5 | $25 | $10 | 7.5 |
| `claude-opus-4-8` | Go (Paid) | ✅ LiveBench | Plan, Review | 77.7 | 66.6 | 88.3 | 64.9 | 69.9 | $5 | $25 | $10 | 7.8 |
| `claude-opus-5` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 84.7 | 87.1 | 92.2 | 83.3 | — | $5 | $25 | $10 | 8.5 |
| `claude-opus-5-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 82.4 | 87.5 | 80.6 | 80.8 | 76.0 | $4 | $20 | $8 | 10.3 |
| `claude-sonnet-4-6` | Go (Paid) | ✅ LiveBench | Plan, Review | 73.4 | 57.3 | 85.6 | 57.0 | 67.2 | $3 | $15 | $6 | 12.2 |
| `claude-sonnet-5` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.5 | 62.9 | 87.0 | 53.4 | 68.5 | $2 | $10 | $4 | 18.9 |
| `claude-sonnet-5-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 77.4 | 86.0 | 75.0 | 72.6 | 69.6 | $2 | $10 | $4 | 19.4 |
| `codestral-embed` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.15 | $0 | $0.1125 | — |
| `cohere-embed-v5-fast` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.08 | $0 | $0.06 | — |
| `cohere-embed-v5-pro` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.12 | $0 | $0.09 | — |
| `deepseek-v4-pro` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.6 | 53.6 | 83.9 | 56.4 | 70.3 | $0.66 | $1.98 | $0.99 | 73.3 |
| `deepseek-v4.1-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 73.3 | 80.4 | 89.1 | 79.8 | — | $0.15 | $0.6 | $0.2625 | 279.2 |
| `deepseek-v4.1-flash-fast` | Go (Paid) | 📋 Fallback | Plan, Review | 65.9 | 77.0 | 87.0 | 55.0 | 80.0 | $0.3 | $1.2 | $0.525 | 125.5 |
| `deepseek-v4.1-flash-free` | Free | ✅ LiveBench v2 | Plan, Review | 73.3 | 80.4 | 89.1 | 79.8 | — | Free | Free | Free | — |
| `deepseek-v4.1-flash-ultra-fast` | Go (Paid) | 📋 Fallback | Plan, Review | 65.9 | 77.0 | 87.0 | 55.0 | 80.0 | $1.2 | $4.8 | $2.1 | 31.4 |
| `flint-v1.1-free` | Free | 📋 Fallback | UITest, APITest | 66.0 | 75.0 | 72.0 | 5.0 | 68.0 | Free | Free | Free | — |
| `freemodel/gpt-6-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 85.7 | 87.5 | 92.7 | 80.0 | — | — | — | — | — |
| `freemodel/gpt-6-luna` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 63.7 | 70.8 | 81.8 | 76.1 | — | — | — | — | — |
| `freemodel/gpt-6-sol` | Go (Paid) | 📋 Fallback | UITest, APITest | 73.8 | 75.2 | 73.3 | 73.1 | 68.3 | — | — | — | — |
| `freemodel/gpt-6.1-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 83.6 | 82.1 | 92.6 | 79.6 | — | — | — | — | — |
| `freemodel/gpt-6.1-terra` | Go (Paid) | ✅ LiveBench v2 | UITest, APITest | 81.1 | 89.2 | 88.7 | 79.7 | — | — | — | — | — |
| `freemodel/gpt-6.2-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 82.5 | 83.7 | 90.6 | 80.0 | — | — | — | — | — |
| `freemodel/gpt-6.3-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 86.3 | 89.1 | 90.1 | 84.3 | — | — | — | — | — |
| `gemini-3.5-flash` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.4 | 60.7 | 81.6 | 67.8 | 77.6 | $1.5 | $9 | $3.375 | 22.3 |
| `gemini-3.5-flash-lite` | Go (Paid) | 📋 Fallback | Plan, Review | 48.1 | 46.0 | 48.3 | 46.2 | 47.5 | $0.3 | $2.5 | $0.85 | 56.6 |
| `gemini-3.6-flash` | Go (Paid) | 📋 Fallback | Design, Plan | 61.8 | 58.0 | 60.9 | 64.0 | 58.5 | $0.75 | $3.75 | $1.5 | 41.2 |
| `gemini-3.7-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 66.7 | 65.0 | 67.1 | 65.6 | 62.5 | $0.75 | $3.75 | $1.5 | 44.5 |
| `gemini-3.8-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.0 | 73.3 | 89.3 | 69.7 | — | $0.75 | $3.75 | $1.5 | 40.7 |
| `gemini-3.8-flash-lite-tts` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.0 | 73.3 | 89.3 | 69.7 | — | $0.5 | — | — | — |
| `gemini-3.8-flash-tts` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.0 | 73.3 | 89.3 | 69.7 | — | $0.5 | — | — | — |
| `gemini-4-argon` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 80.5 | 85.7 | 95.1 | 69.2 | — | $4 | $20 | $8 | 10.1 |
| `gemini-4-carbon` | Go (Paid) | ✅ LiveBench v2 | UITest, APITest | 84.7 | 91.0 | 90.6 | 80.2 | — | $4 | $20 | $8 | 10.6 |
| `gemini-4-hydrogen` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 79.0 | 78.5 | 88.6 | 77.3 | — | $1.5 | $7.5 | $3 | 26.3 |
| `gemini-4-neon` | Go (Paid) | ✅ LiveBench v2 | UITest, APITest | 88.4 | 89.7 | 89.6 | 81.5 | — | $3 | $15 | $6 | 14.7 |
| `gemini-decision-1` | Go (Paid) | 📋 Fallback | Plan, Review | 66.0 | 30.0 | 66.0 | 40.0 | 50.0 | $0.1 | $0 | $0.075 | 880.0 |
| `gemini-embedding-001` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.15 | $0 | $0.1125 | — |
| `gemini-embedding-2` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.2 | $0 | $0.15 | — |
| `gemini-nano-banana-2.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $7.5 | $3 | — |
| `gemini-nano-banana-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $7.5 | $3 | — |
| `gemini-omni-1.2-flash` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $9 | $3.375 | — |
| `gemini-transcribe-1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.25 | $7.5 | $2.8125 | — |
| `glm-5.3` | Go (Paid) | ✅ LiveBench | Plan, Review | 68.7 | 62.5 | 74.0 | 63.6 | 65.0 | $1.4 | $4.4 | $2.15 | 32.0 |
| `glm-5.3-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 64.7 | 70.9 | 77.6 | 73.7 | — | $0.15 | $0.5 | $0.2375 | 272.4 |
| `glm-5.4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 71.1 | 74.5 | 85.2 | 74.2 | — | $1.4 | $4.4 | $2.15 | 33.1 |
| `google/gemini-2.5-computer-use-preview-10-2025` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `google/gemma-4-26b-a4b-it` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `google/gemma-4-31b-it` | Free | ✅ LiveBench | Triage, Docs | 62.4 | 48.1 | 65.2 | 47.5 | 71.6 | Free | Free | Free | — |
| `gpt-5` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $1.07 | $8.5 | $2.9275 | 26.9 |
| `gpt-5-codex` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.5 | 56.8 | 96.1 | 54.0 | 80.1 | $1.07 | $8.5 | $2.9275 | 26.8 |
| `gpt-5.1` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.6 | 62.3 | 80.4 | 60.4 | 69.9 | $1.07 | $8.5 | $2.9275 | 24.8 |
| `gpt-5.1-codex` | Go (Paid) | ✅ LiveBench | Plan, Review | 69.3 | 60.7 | 77.1 | 41.9 | 66.8 | $1.07 | $8.5 | $2.9275 | 23.7 |
| `gpt-5.1-codex-max` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.4 | 66.6 | 77.0 | 58.2 | 71.1 | $1.25 | $10 | $3.4375 | 21.1 |
| `gpt-5.1-codex-mini` | Go (Paid) | ✅ LiveBench | Plan, Review | 60.8 | 52.0 | 66.3 | 30.0 | 63.1 | $0.25 | $2 | $0.6875 | 88.4 |
| `gpt-5.2` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.2 | 60.6 | 86.1 | 58.4 | 70.1 | $1.75 | $14 | $4.8125 | 15.6 |
| `gpt-5.2-codex` | Go (Paid) | ✅ LiveBench | Plan, Review | 74.0 | 63.1 | 82.8 | 56.0 | 70.1 | $1.75 | $14 | $4.8125 | 15.4 |
| `gpt-5.3-codex` | Go (Paid) | ✅ LiveBench | Plan, Review | 73.2 | 71.0 | 79.3 | 64.3 | 74.0 | $1.75 | $14 | $4.8125 | 15.2 |
| `gpt-5.3-codex-spark` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $1.75 | $14 | $4.8125 | 16.4 |
| `gpt-5.4` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 63.3 | 89.6 | 66.0 | 74.1 | $2.5 | $15 | $5.625 | 14.0 |
| `gpt-5.4-mini` | Go (Paid) | ✅ LiveBench | UITest, APITest | 33.9 | 40.1 | 28.8 | 30.6 | 38.6 | $0.75 | $4.5 | $1.6875 | 20.1 |
| `gpt-5.4-nano` | Go (Paid) | ✅ LiveBench | UITest, APITest | 29.9 | 41.0 | 23.4 | 14.4 | 35.2 | $0.2 | $1.25 | $0.4625 | 64.6 |
| `gpt-5.4-pro` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $30 | $180 | $67.5 | 1.2 |
| `gpt-5.5` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.1 | 56.1 | 78.6 | 70.7 | 73.8 | $5 | $30 | $11.25 | 6.4 |
| `gpt-5.5-pro` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.1 | 56.1 | 78.6 | 70.7 | 73.8 | $30 | $180 | $67.5 | 1.1 |
| `gpt-5.6-luna` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $0.2 | $1.2 | $0.45 | 175.1 |
| `gpt-5.6-sol` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $4 | $20 | $8 | 9.8 |
| `gpt-5.6-terra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 71.6 | 84.2 | 90.6 | 70.9 | — | $2 | $12 | $4.5 | 15.9 |
| `gpt-6-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 85.7 | 87.5 | 92.7 | 80.0 | — | $10 | $50 | $20 | 4.3 |
| `gpt-6-luna` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 63.7 | 70.8 | 81.8 | 76.1 | — | $0.1 | $0.5 | $0.2 | 318.5 |
| `gpt-6-luna-decision` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 63.7 | 70.8 | 81.8 | 76.1 | — | $0.1 | $0 | $0.075 | 849.3 |
| `gpt-6-sol` | Go (Paid) | 📋 Fallback | UITest, APITest | 73.8 | 75.2 | 73.3 | 73.1 | 68.3 | $2 | $10 | $4 | 18.4 |
| `gpt-6.1-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 83.6 | 82.1 | 92.6 | 79.6 | — | $2 | $10 | $4 | 20.9 |
| `gpt-6.2-astra` | Go (Paid) | ✅ LiveBench v2 | UITest, APITest | 86.5 | 91.9 | 91.6 | 82.8 | — | $8 | $40 | $16 | 5.4 |
| `gpt-6.2-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 82.5 | 83.7 | 90.6 | 80.0 | — | $2 | $10 | $4 | 20.6 |
| `gpt-6.3-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 86.3 | 89.1 | 90.1 | 84.3 | — | $8 | $40 | $16 | 5.4 |
| `gpt-image-2.5-sunburst` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $8 | $30 | $13.5 | — |
| `gpt-live-1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `gpt-live-1.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `gpt-transcribe` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-4.5` | Go (Paid) | 📋 Fallback | Design, UITest | 60.5 | 60.7 | 59.9 | 62.7 | 57.8 | $2 | $6 | $3 | 20.2 |
| `grok-4.6` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 68.1 | 76.7 | 91.2 | 76.3 | — | $2 | $6 | $3 | 22.7 |
| `grok-4.7` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.3 | 73.1 | 82.7 | 75.0 | — | $2 | $6 | $3 | 23.4 |
| `grok-build-0.1` | Go (Paid) | ✅ LiveBench | Plan, Review | 68.6 | 53.6 | 76.0 | 53.4 | 70.2 | $1 | $2 | $1.25 | 54.9 |
| `grok-imagine-image-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-imagine-video-1.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-imagine-video-1.5-lite` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-voice-transcribe-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-voice-tts-1.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $15 | — | — | — |
| `hy4` | Go (Paid) | 📋 Fallback | Plan, Review | 79.2 | 68.9 | 85.0 | 84.0 | 78.0 | $0.834 | $2.501 | $1.2508 | 63.3 |
| `hy4-flash` | Go (Paid) | 📋 Fallback | Design, Plan | 52.0 | 52.0 | 58.0 | 60.0 | 58.0 | $0.07 | $0.281 | $0.1228 | 423.5 |
| `hy4-flash-free` | Free | 📋 Fallback | Design, Plan | 52.0 | 52.0 | 58.0 | 60.0 | 58.0 | Free | Free | Free | — |
| `iceman-contributor-free` | Free | 📋 Fallback | Triage, Docs | 19.0 | 30.0 | 25.0 | 5.0 | 35.0 | Free | Free | Free | — |
| `iceman-free` | Free | 📋 Fallback | Triage, Docs | 19.0 | 30.0 | 25.0 | 5.0 | 35.0 | Free | Free | Free | — |
| `jev-1.13` | Go (Paid) | 📋 Fallback | Plan, Review | 67.8 | 30.0 | 67.8 | 5.0 | 50.0 | $0.042 | $0 | $0.0315 | 2152.4 |
| `jev-1.13-free` | Free | 📋 Fallback | Plan, Review | 67.8 | 30.0 | 67.8 | 5.0 | 50.0 | Free | Free | Free | — |
| `jev-1.14` | Go (Paid) | 📋 Fallback | Plan, Review | 66.2 | 30.0 | 66.2 | 40.0 | 50.0 | $0.042 | $0 | $0.0315 | 2101.6 |
| `kimi-k3` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 69.4 | 53.1 | 90.7 | 72.5 | — | $3 | $15 | $6 | 11.6 |
| `kimi-k3.1-pro` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 72.6 | 67.8 | 91.1 | 73.7 | — | $2 | $10 | $4 | 18.1 |
| `kokoro-82m` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.99 | — | — | — |
| `longcat-2.5` | Go (Paid) | 📋 Fallback | Triage, Docs | 55.0 | 66.0 | 84.0 | 40.0 | 86.0 | $0.3 | $1.2 | $0.525 | 104.8 |
| `mimo-v2.6-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 64.0 | 75.0 | 84.0 | 40.0 | 76.0 | $0.14 | $0.28 | $0.175 | 365.7 |
| `mimo-v2.6-flash-free` | Free | 📋 Fallback | Plan, Review | 60.0 | 71.0 | 80.0 | 38.0 | 72.0 | Free | Free | Free | — |
| `mimo-v2.6-pro` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 69.9 | 64.5 | 79.6 | 74.3 | — | $0.435 | $0.87 | $0.5437 | 128.6 |
| `minimax-m2.5` | Go (Paid) | ✅ LiveBench | Plan, Review | 60.3 | 59.3 | 62.3 | 31.3 | 62.2 | $0.3 | $1.2 | $0.525 | 114.9 |
| `minimax-m2.7` | Go (Paid) | ✅ LiveBench | Plan, Review | 65.0 | 52.0 | 72.4 | 34.0 | 67.4 | $0.3 | $1.2 | $0.525 | 123.8 |
| `minimax-m3` | Go (Paid) | ✅ LiveBench | Plan, Review | 67.5 | 51.7 | 76.7 | 50.2 | 66.9 | $0.3 | $1.2 | $0.525 | 128.6 |
| `minimax-m3.1-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 68.2 | 68.8 | 82.9 | 71.2 | — | $0.15 | $0.6 | $0.2625 | 259.8 |
| `minimax-m4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 75.3 | 79.3 | 85.8 | 77.3 | — | $0.8 | $3.1 | $1.375 | 54.8 |
| `mistral-embed` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.1 | $0 | $0.075 | — |
| `mistral-large-4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 43.7 | 44.4 | 83.9 | 60.7 | — | $0.68 | $2.09 | $1.0325 | 42.3 |
| `muse-ember-1.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.1 | $0.5 | $0.2 | — |
| `muse-ember-1.1` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 73.5 | 78.2 | 90.6 | 70.8 | — | $0.07 | $0.35 | $0.14 | 525.0 |
| `muse-ember-1.1-free` | Free | ✅ LiveBench v2 | Plan, Review | 73.5 | 78.2 | 90.6 | 70.8 | — | Free | Free | Free | — |
| `muse-spark-1.2` | Go (Paid) | 📋 Fallback | Plan, Review | 66.0 | 59.3 | 83.0 | 55.0 | 74.0 | $1.25 | $4.25 | $2 | 33.0 |
| `muse-spark-1.2-contributor` | Go (Paid) | 📋 Fallback | Plan, Review | 66.0 | 59.3 | 83.0 | 55.0 | 74.0 | $0.1 | $0.2 | $0.125 | 528.0 |
| `muse-spark-1.3` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.0 | 84.4 | 89.7 | 74.8 | — | $1.25 | $4.25 | $2 | 35.0 |
| `muse-spark-1.3-contributor` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.0 | 84.4 | 89.7 | 74.8 | — | $0.1 | $0.2 | $0.125 | 560.0 |
| `muse-wonder-1.0` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 73.9 | 74.9 | 90.6 | 70.9 | — | $4 | $20 | $8 | 9.2 |
| `nemotron-3.5-lightning-free` | Free | 📋 Fallback | Triage, Docs | 45.0 | 36.2 | 58.0 | 5.0 | 72.0 | Free | Free | Free | — |
| `nemotron-3.5-super-vl-free` | Free | 📋 Fallback | Plan, Review | 51.5 | 65.5 | 78.8 | 55.0 | 71.0 | Free | Free | Free | — |
| `openrouter/antdigital/lingdt-decision-fast-1.0:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/baidu/ernie-5.5-flash-preview:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/cohere/north-mini-code:free` | Free | 📋 Fallback | Triage, Docs | 32.0 | 35.0 | 38.0 | 5.0 | 40.0 | Free | Free | Free | — |
| `openrouter/google/gemma-4-26b-a4b-it:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/google/gemma-4-31b-it:free` | Free | ✅ LiveBench | Triage, Docs | 62.4 | 48.1 | 65.2 | 47.5 | 71.6 | Free | Free | Free | — |
| `openrouter/inclusionai/ling-3.2-flash:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/liquid/lfm-3-1.7b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nace-ai/drex-v1.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/nace-ai/drex-v2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/nvidia/nemotron-3-embed-1b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | Free | ✅ LiveBench | Triage, Docs | 50.7 | 56.5 | 42.9 | 36.5 | 62.5 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-embed-1b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-embed-8b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-lightning:free` | Free | 📋 Fallback | Triage, Docs | 45.0 | 36.2 | 58.0 | 5.0 | 72.0 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-super-vl:free` | Free | 📋 Fallback | Plan, Review | 51.5 | 65.5 | 78.8 | 55.0 | 71.0 | Free | Free | Free | — |
| `openrouter/openrouter/free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/parallel/decisions-fast` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/particle-ai/particle-1:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/perplexity/pplx-decider-flash-v1.3:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/perplexity/pplx-decider-v1.3:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/recursive/flint-v1.0:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/recursive/flint-v1.1:free` | Free | 📋 Fallback | UITest, APITest | 66.0 | 75.0 | 72.0 | 5.0 | 68.0 | Free | Free | Free | — |
| `openrouter/respan/span-01-lite` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/respan/span-01-lite:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/scaledown/toolcall:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/thinkingmachines/inkling-2-small:free` | Free | ✅ LiveBench v2 | Plan, Review | 66.3 | 78.9 | 87.1 | 65.7 | — | Free | Free | Free | — |
| `openrouter/~unbiased/pareto-latest` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `orcarouter/deepseek/deepseek-v4-flash-free` | Free | ✅ LiveBench | Plan, Review | 66.1 | 50.3 | 73.1 | 46.9 | 69.4 | Free | Free | Free | — |
| `orcarouter/orcarouter/auto` | Free | ✅ LiveBench | Plan, Review | 75.1 | 60.7 | 84.9 | 66.5 | 70.7 | Free | Free | Free | — |
| `orcarouter/orcarouter/free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `orcarouter/tencent/hy3-free` | Free | 📋 Fallback | Plan, Review | 54.0 | 55.0 | 60.0 | 8.0 | 58.0 | Free | Free | Free | — |
| `orcarouter/z-ai/glm-5.3-flash-free` | Free | ✅ LiveBench v2 | Plan, Review | 64.7 | 70.9 | 77.6 | 73.7 | — | Free | Free | Free | — |
| `qwen3-embedding-8b` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.01 | $0 | $0.0075 | — |
| `qwen3.5-plus` | Go (Paid) | 📋 Fallback | Plan, Review | 58.0 | 52.0 | 62.0 | 42.0 | 60.0 | $0.2 | $1.2 | $0.45 | 128.9 |
| `qwen3.6-plus` | Go (Paid) | ✅ LiveBench | Plan, Review | 69.0 | 56.1 | 77.0 | 52.5 | 67.7 | $0.5 | $3 | $1.125 | 61.3 |
| `qwen3.7-plus` | Go (Paid) | 📋 Fallback | Plan, Triage | 66.0 | 62.0 | 72.0 | 62.0 | 72.0 | $0.4 | $1.6 | $0.7 | 94.3 |
| `qwen3.8-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 62.9 | 59.0 | 86.0 | 60.0 | 81.3 | $0.15 | $0.47 | $0.23 | 273.5 |
| `qwen3.8-max` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 64.7 | 60.9 | 88.2 | 76.6 | — | $2 | $6 | $3 | 21.6 |
| `qwen3.8-omni-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 59.0 | 60.8 | 82.0 | 64.9 | 55.5 | $0.113 | $0.382 | $0.1803 | 327.2 |
| `qwen4-max` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 76.6 | 69.8 | 92.2 | 79.1 | — | $1.5 | $4.5 | $2.25 | 34.0 |
| `seedance-2.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `seedance-2.5-flash` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `seedream-5.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `sonic-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $65 | — | — | — |
| `step-5` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 57.9 | 67.6 | 83.8 | 70.8 | — | $1 | $2.7 | $1.425 | 40.6 |
| `subq-savant-1.4-free` | Free | 📋 Fallback | Plan, Review | 65.0 | 72.0 | 85.0 | 45.0 | 65.0 | Free | Free | Free | — |
| `text-embedding-3-large` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.13 | $0 | $0.0975 | — |
| `text-embedding-3-small` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.02 | $0 | $0.015 | — |
| `tidepool-alpha-free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `veo-3.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `veo-3.1-fast` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `vercel-ai-gateway/meta/muse-ember-1.1` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 73.5 | 78.2 | 90.6 | 70.8 | — | $0.07 | $0.35 | $0.14 | 525.0 |
| `vercel-ai-gateway/nvidia/nemotron-3.5-lightning-free` | Free | 📋 Fallback | Triage, Docs | 45.0 | 36.2 | 58.0 | 5.0 | 72.0 | Free | Free | Free | — |
| `vercel-ai-gateway/recursive/flint-v1.1` | Free | 📋 Fallback | UITest, APITest | 66.0 | 75.0 | 72.0 | 5.0 | 68.0 | Free | Free | Free | — |
| `vercel-ai-gateway/reflection/beam-contributor` | Free | 📋 Fallback | Triage, Docs | 56.5 | 58.0 | 76.0 | 5.0 | 79.6 | Free | Free | Free | — |
| `vercel-ai-gateway/scaledown/toolcall` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `vercel-ai-gateway/stealth/glyph-cluster` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `voxtral-mini-transcribe-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `voxtral-small-transcribe-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `voxtral-tts-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $13 | — | — | — |
| `voyage-4` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.06 | $0 | $0.045 | — |
| `voyage-code-4` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.12 | $0 | $0.09 | — |
| `whisper-large-v3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `whisper-large-v3-turbo` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
