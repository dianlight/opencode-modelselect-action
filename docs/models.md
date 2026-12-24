# Model Recommendations by Task Type

> Automatically updated by the `opencode-maintenance` workflow from
> `data/model-config.json` and LiveBench. Do not edit by hand.

## Model Recommendations by Task Type

> Automatically updated by `opencode-maintenance` workflow.
> Last updated: **2026-12-24 20:58 UTC**.
> LiveBench data: **352 models scored** (37 v2, 315 v1-only).
> LiveBench v2 snapshot: **2026-12-16**.
> v2 Source: https://livebench.ai/data/20261216/table.csv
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
| `ui-design` (UI Design) | UI design, components, layouts, mockups | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | 🏆 `opencode-go/gpt-6.2-astra` (91.0, $8/$40) |
| `ui-testing` (UI Testing) | Playwright, Cypress, E2E, frontend tests | `opencode/flint-v1.1-free` (75.0, Free) | `opencode/flint-v1.1-free` (75.0, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `api-testing` (API Testing) | API testing, integration tests, OpenAPI, Postman | `opencode/flint-v1.1-free` (75.0, Free) | `opencode/flint-v1.1-free` (75.0, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `docs` (Docs) | Documentation, READMEs, changelogs, docstrings | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `debug` (Debug) | Debugging, reproductions, crash and exception triage | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `refactor` (Refactor) | Refactoring, cleanup, tech-debt reduction | `opencode/flint-v1.1-free` (75.0, Free) | `opencode/flint-v1.1-free` (75.0, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `security` (Security) | Security review, vulnerabilities, hardening | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `code` (Code) | Code generation, implementation, features | `opencode/flint-v1.1-free` (75.0, Free) | `opencode/flint-v1.1-free` (75.0, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `mechanical-engineer` (Mechanical Engineer) | Mechanical engineering, calculations, CAD, thermodynamics, materials | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `web-search` (Web Search) | Ricerche approfondite sul web, sintesi multi-fonte | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `generic` (Generic) | General Q&A, explanations, analysis, everything else | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `small-model` (Small Model) | Lightweight utility tasks: commit messages, session titles/renames, summaries | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `tts` (Text to Speech) | Text-to-speech synthesis, voice generation | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `speech` (Speech) | Realtime speech, voice chat, audio conversation | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `embedding` (Embedding) | Text and multimodal embeddings, vectorization | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `music` (Music) | Music generation, audio composition | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |
| `decision` (Decision) | Decision and classification routing | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `router` (Router) | Model routing, dispatch, orchestration | `opencode/muse-ember-1.1-free` (90.6, Free) | `opencode/muse-ember-1.1-free` (90.6, Free) | 🏆 `opencode-go/muse-ember-1.1-free` (90.6, Free) |
| `tool-call` (Tool Call) | Tool calling, function calling, agent tool use | `opencode/flint-v1.1-free` (75.0, Free) | `opencode/flint-v1.1-free` (75.0, Free) | 🏆 `opencode-go/claude-haiku-5-5` (91.4, $0.1/$0.5) |
| `image` (Image) | Image generation and editing | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | 🏆 `opencode-go/gpt-6.2-astra` (91.0, $8/$40) |
| `video` (Video) | Video generation and editing | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | `opencode/deepseek-v4.1-flash-free` (80.2, Free) | 🏆 `opencode-go/gpt-6.2-astra` (91.0, $8/$40) |
| `transcription` (Transcription) | Audio transcription, speech-to-text | `opencode/mimo-v2.6-flash-free` (72.0, Free) | `opencode/beam-contributor` (79.6, Free) | 🏆 `opencode-go/longcat-2.5` (86.0, $0.3/$1.2) |


### LiveBench Score Reference

> Token costs ($/1M, blended 75% in / 25% out). Value = Overall ÷ Blended $/1M (higher = better value).
> Value shows `—` when it cannot be computed: Free models cost $0
> (value would be infinite), and paid models with unknown pricing
> (`—` in the cost columns) have no divisor.

| Model | Tier | Source | Best For | Overall | Coding | Reasoning | Vision | Instruction Following | In $/1M | Out $/1M | Blended $/1M | Value |
|-------|------|--------|----------|---------|--------|-----------|--------|----------------------|---------|----------|--------------|-------|
| `amazon-ergo-1.0` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.6 | 65.6 | 87.7 | 72.9 | — | $1.1 | $3.3 | $1.65 | 37.3 |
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
| `claude-opus-5` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 83.8 | 79.3 | 92.2 | 84.5 | — | $5 | $25 | $10 | 8.4 |
| `claude-opus-5-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 82.4 | 87.5 | 80.6 | 80.8 | 76.0 | $4 | $20 | $8 | 10.3 |
| `claude-opus-5-6` | Go (Paid) | 📋 Fallback | UITest, APITest | 83.9 | 89.0 | 82.0 | 82.2 | 77.3 | $4 | $20 | $8 | 10.5 |
| `claude-sonnet-4-6` | Go (Paid) | ✅ LiveBench | Plan, Review | 73.4 | 57.3 | 85.6 | 57.0 | 67.2 | $3 | $15 | $6 | 12.2 |
| `claude-sonnet-5` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.5 | 62.9 | 87.0 | 53.4 | 68.5 | $2 | $10 | $4 | 18.9 |
| `claude-sonnet-5-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 77.4 | 86.0 | 75.0 | 72.6 | 69.6 | $2 | $10 | $4 | 19.4 |
| `claude-sonnet-5-6` | Go (Paid) | 📋 Fallback | UITest, APITest | 78.2 | 86.8 | 75.7 | 73.3 | 70.2 | $2 | $10 | $4 | 19.6 |
| `codestral-embed` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.15 | $0 | $0.1125 | — |
| `cohere-embed-v5-fast` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.08 | $0 | $0.06 | — |
| `cohere-embed-v5-pro` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.12 | $0 | $0.09 | — |
| `deepseek-v4-pro` | Go (Paid) | ✅ LiveBench | Plan, Review | 72.6 | 53.6 | 83.9 | 56.4 | 70.3 | $0.66 | $1.98 | $0.99 | 73.3 |
| `deepseek-v4.1-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 71.1 | 64.1 | 89.1 | 80.2 | — | $0.15 | $0.6 | $0.2625 | 270.9 |
| `deepseek-v4.1-flash-fast` | Go (Paid) | 📋 Fallback | Plan, Review | 65.9 | 77.0 | 87.0 | 55.0 | 80.0 | $0.3 | $1.2 | $0.525 | 125.5 |
| `deepseek-v4.1-flash-free` | Free | ✅ LiveBench v2 | Plan, Review | 71.1 | 64.1 | 89.1 | 80.2 | — | Free | Free | Free | — |
| `deepseek-v4.1-flash-ultra-fast` | Go (Paid) | 📋 Fallback | Plan, Review | 65.9 | 77.0 | 87.0 | 55.0 | 80.0 | $1.2 | $4.8 | $2.1 | 31.4 |
| `flint-v1.1-free` | Free | 📋 Fallback | UITest, APITest | 66.0 | 75.0 | 72.0 | 5.0 | 68.0 | Free | Free | Free | — |
| `freemodel/gpt-6-astra` | Go (Paid) | 📋 Fallback | Plan, Review | 83.7 | 82.5 | 87.7 | 79.5 | 78.7 | — | — | — | — |
| `freemodel/gpt-6-luna` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.8 | 58.1 | 81.8 | 76.1 | — | — | — | — | — |
| `freemodel/gpt-6-sol` | Go (Paid) | 📋 Fallback | UITest, APITest | 73.8 | 75.2 | 73.3 | 73.1 | 68.3 | — | — | — | — |
| `freemodel/gpt-6.1-sol` | Go (Paid) | 📋 Fallback | Plan, Review | 81.1 | 80.9 | 82.7 | 77.0 | 74.1 | — | — | — | — |
| `freemodel/gpt-6.1-terra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 79.6 | 77.7 | 88.7 | 81.0 | — | — | — | — | — |
| `freemodel/gpt-6.2-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 82.2 | 77.8 | 90.6 | 83.8 | — | — | — | — | — |
| `freemodel/gpt-6.3-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 86.3 | 88.6 | 90.1 | 84.8 | — | — | — | — | — |
| `gemini-3.5-flash` | Go (Paid) | ✅ LiveBench | Plan, Review | 75.4 | 60.7 | 81.6 | 67.8 | 77.6 | $1.5 | $9 | $3.375 | 22.3 |
| `gemini-3.5-flash-lite` | Go (Paid) | 📋 Fallback | Plan, Review | 48.1 | 46.0 | 48.3 | 46.2 | 47.5 | $0.3 | $2.5 | $0.85 | 56.6 |
| `gemini-3.6-flash` | Go (Paid) | 📋 Fallback | Design, image | 61.8 | 58.0 | 60.9 | 64.0 | 58.5 | $0.75 | $3.75 | $1.5 | 41.2 |
| `gemini-3.7-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 66.7 | 65.0 | 67.1 | 65.6 | 62.5 | $0.75 | $3.75 | $1.5 | 44.5 |
| `gemini-3.8-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 67.9 | 65.2 | 69.4 | 65.9 | 65.7 | $0.75 | $3.75 | $1.5 | 45.3 |
| `gemini-3.8-flash-lite-tts` | Go (Paid) | 📋 Fallback | Plan, Review | 67.9 | 65.2 | 69.4 | 65.9 | 65.7 | $0.5 | — | — | — |
| `gemini-3.8-flash-tts` | Go (Paid) | 📋 Fallback | Plan, Review | 67.9 | 65.2 | 69.4 | 65.9 | 65.7 | $0.5 | — | — | — |
| `gemini-4-argon` | Go (Paid) | 📋 Fallback | UITest, APITest | 79.4 | 79.4 | 77.6 | 74.0 | 74.3 | $4 | $20 | $8 | 9.9 |
| `gemini-4-carbon` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 83.6 | 83.3 | 90.6 | 80.8 | — | $4 | $20 | $8 | 10.4 |
| `gemini-4-hydrogen` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 77.7 | 68.6 | 88.6 | 77.8 | — | $1.5 | $7.5 | $3 | 25.9 |
| `gemini-4-neon` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 86.9 | 79.0 | 89.6 | 81.7 | — | $3 | $15 | $6 | 14.5 |
| `gemini-decision-1` | Go (Paid) | 📋 Fallback | Plan, Review | 66.0 | 30.0 | 66.0 | 40.0 | 50.0 | $0.1 | $0 | $0.075 | 880.0 |
| `gemini-decision-2` | Go (Paid) | 📋 Fallback | Plan, Review | 78.6 | 30.0 | 78.6 | 40.0 | 50.0 | $0.1 | $0 | $0.075 | 1048.0 |
| `gemini-embedding-001` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.15 | $0 | $0.1125 | — |
| `gemini-embedding-2` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.2 | $0 | $0.15 | — |
| `gemini-helium` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 83.1 | 73.8 | 90.2 | 76.0 | — | $1.5 | $7.5 | $3 | 27.7 |
| `gemini-nano-banana-2.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $7.5 | $3 | — |
| `gemini-nano-banana-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $7.5 | $3 | — |
| `gemini-omni-1.2-flash` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.5 | $9 | $3.375 | — |
| `gemini-transcribe-1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $1.25 | $7.5 | $2.8125 | — |
| `glm-5.3` | Go (Paid) | ✅ LiveBench | Plan, Review | 68.7 | 62.5 | 74.0 | 63.6 | 65.0 | $1.4 | $4.4 | $2.15 | 32.0 |
| `glm-5.3-fast` | Go (Paid) | ✅ LiveBench | Plan, Review | 68.7 | 62.5 | 74.0 | 63.6 | 65.0 | $2.8 | $8.8 | $4.3 | 16.0 |
| `glm-5.3-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 63.6 | 63.4 | 77.6 | 73.7 | — | $0.15 | $0.5 | $0.2375 | 267.8 |
| `glm-5.4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 69.3 | 60.4 | 85.2 | 75.8 | — | $1.4 | $4.4 | $2.15 | 32.2 |
| `google/gemini-2.5-computer-use-preview-10-2025` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `google/gemma-4-26b-a4b-it` | Free | 📋 Fallback | Design, image | 37.6 | 33.1 | 35.8 | 40.0 | 34.6 | Free | Free | Free | — |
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
| `gpt-5.6-terra` | Go (Paid) | ✅ LiveBench | Plan, Review | 78.8 | 60.0 | 93.0 | 57.0 | 81.6 | $2 | $12 | $4.5 | 17.5 |
| `gpt-6-astra` | Go (Paid) | 📋 Fallback | Plan, Review | 83.7 | 82.5 | 87.7 | 79.5 | 78.7 | $10 | $50 | $20 | 4.2 |
| `gpt-6-luna` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.8 | 58.1 | 81.8 | 76.1 | — | $0.1 | $0.5 | $0.2 | 309.0 |
| `gpt-6-luna-decision` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 61.8 | 58.1 | 81.8 | 76.1 | — | $0.1 | $0 | $0.075 | 824.0 |
| `gpt-6-sol` | Go (Paid) | 📋 Fallback | UITest, APITest | 73.8 | 75.2 | 73.3 | 73.1 | 68.3 | $2 | $10 | $4 | 18.4 |
| `gpt-6.1-sol` | Go (Paid) | 📋 Fallback | Plan, Review | 81.1 | 80.9 | 82.7 | 77.0 | 74.1 | $2 | $10 | $4 | 20.3 |
| `gpt-6.2-astra` | Go (Paid) | 📋 Fallback | Plan, Review | 91.4 | 90.3 | 92.7 | 91.0 | 83.0 | $8 | $40 | $16 | 5.7 |
| `gpt-6.2-sol` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 82.2 | 77.8 | 90.6 | 83.8 | — | $2 | $10 | $4 | 20.6 |
| `gpt-6.3-astra` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 86.3 | 88.6 | 90.1 | 84.8 | — | $8 | $40 | $16 | 5.4 |
| `gpt-image-2.5-sunburst` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $8 | $30 | $13.5 | — |
| `gpt-live-1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `gpt-live-1.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `gpt-transcribe` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-4.5` | Go (Paid) | 📋 Fallback | Design, image | 60.5 | 60.7 | 59.9 | 62.7 | 57.8 | $2 | $6 | $3 | 20.2 |
| `grok-4.6` | Go (Paid) | 📋 Fallback | UITest, APITest | 65.4 | 67.6 | 62.9 | 67.3 | 61.8 | $2 | $6 | $3 | 21.8 |
| `grok-4.7` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 67.1 | 50.3 | 82.7 | 75.4 | — | $2 | $6 | $3 | 22.4 |
| `grok-build-0.1` | Go (Paid) | ✅ LiveBench | Plan, Review | 68.6 | 53.6 | 76.0 | 53.4 | 70.2 | $1 | $2 | $1.25 | 54.9 |
| `grok-imagine-image-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-imagine-video-1.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-imagine-video-1.5-lite` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-voice-transcribe-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `grok-voice-tts-1.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $15 | — | — | — |
| `hy4` | Go (Paid) | 📋 Fallback | Plan, Review | 79.2 | 68.9 | 85.0 | 84.0 | 78.0 | $0.834 | $2.501 | $1.2508 | 63.3 |
| `hy4-flash` | Go (Paid) | 📋 Fallback | Design, image | 52.0 | 52.0 | 58.0 | 60.0 | 58.0 | $0.07 | $0.281 | $0.1228 | 423.5 |
| `hy4-flash-free` | Free | 📋 Fallback | Design, image | 52.0 | 52.0 | 58.0 | 60.0 | 58.0 | Free | Free | Free | — |
| `iceman-contributor-free` | Free | 📋 Fallback | Triage, Docs | 19.0 | 30.0 | 25.0 | 5.0 | 35.0 | Free | Free | Free | — |
| `iceman-free` | Free | 📋 Fallback | Triage, Docs | 19.0 | 30.0 | 25.0 | 5.0 | 35.0 | Free | Free | Free | — |
| `jev-1.13` | Go (Paid) | 📋 Fallback | Plan, Review | 67.8 | 30.0 | 67.8 | 5.0 | 50.0 | $0.042 | $0 | $0.0315 | 2152.4 |
| `jev-1.13-free` | Free | 📋 Fallback | Plan, Review | 67.8 | 30.0 | 67.8 | 5.0 | 50.0 | Free | Free | Free | — |
| `jev-1.14` | Go (Paid) | 📋 Fallback | Plan, Review | 66.2 | 30.0 | 66.2 | 40.0 | 50.0 | $0.042 | $0 | $0.0315 | 2101.6 |
| `jev-1.16` | Go (Paid) | 📋 Fallback | Plan, Review | 73.3 | 30.0 | 73.3 | 40.0 | 50.0 | $0.021 | $0 | $0.0158 | 4639.2 |
| `kimi-k3` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.6 | 51.0 | 91.1 | 76.3 | — | $3 | $15 | $6 | 11.8 |
| `kimi-k3.1-pro` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.6 | 51.0 | 91.1 | 76.3 | — | $2 | $10 | $4 | 17.6 |
| `kimi-k3.1-pro-fast` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.6 | 51.0 | 91.1 | 76.3 | — | $4 | $20 | $8 | 8.8 |
| `kimi-k3.2-flash` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.3 | $1.2 | $0.525 | — |
| `kokoro-82m` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.99 | — | — | — |
| `longcat-2.5` | Go (Paid) | 📋 Fallback | Triage, Docs | 55.0 | 66.0 | 84.0 | 40.0 | 86.0 | $0.3 | $1.2 | $0.525 | 104.8 |
| `mimo-v2.6-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 64.0 | 75.0 | 84.0 | 40.0 | 76.0 | $0.14 | $0.28 | $0.175 | 365.7 |
| `mimo-v2.6-flash-free` | Free | 📋 Fallback | Plan, Review | 60.0 | 71.0 | 80.0 | 38.0 | 72.0 | Free | Free | Free | — |
| `mimo-v2.6-pro` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 66.6 | 42.0 | 79.6 | 73.5 | — | $0.435 | $0.87 | $0.5437 | 122.5 |
| `minimax-h3-highspeed` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `minimax-h3-image` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $2.3 | $3.8 | $2.675 | — |
| `minimax-h3-lite` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `minimax-h3-video` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `minimax-m2.5` | Go (Paid) | ✅ LiveBench | Plan, Review | 60.3 | 59.3 | 62.3 | 31.3 | 62.2 | $0.3 | $1.2 | $0.525 | 114.9 |
| `minimax-m2.7` | Go (Paid) | ✅ LiveBench | Plan, Review | 65.0 | 52.0 | 72.4 | 34.0 | 67.4 | $0.3 | $1.2 | $0.525 | 123.8 |
| `minimax-m3` | Go (Paid) | ✅ LiveBench | Plan, Review | 67.5 | 51.7 | 76.7 | 50.2 | 66.9 | $0.3 | $1.2 | $0.525 | 128.6 |
| `minimax-m3.1-flash` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 66.1 | 53.7 | 82.9 | 71.6 | — | $0.15 | $0.6 | $0.2625 | 251.8 |
| `minimax-m4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 72.7 | 60.2 | 85.8 | 78.0 | — | $0.8 | $3.1 | $1.375 | 52.9 |
| `mistral-embed` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.1 | $0 | $0.075 | — |
| `mistral-large-4` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 60.0 | 56.0 | 85.2 | 80.1 | — | $0.68 | $2.09 | $1.0325 | 58.1 |
| `muse-ember-1.0` | Go (Paid) | 📋 Fallback | Plan, Review | 59.9 | 40.0 | 60.0 | 40.0 | 59.6 | $0.1 | $0.5 | $0.2 | 299.5 |
| `muse-ember-1.1` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 70.4 | 56.8 | 90.6 | 70.7 | — | $0.07 | $0.35 | $0.14 | 502.9 |
| `muse-ember-1.1-free` | Free | ✅ LiveBench v2 | Plan, Review | 70.4 | 56.8 | 90.6 | 70.7 | — | Free | Free | Free | — |
| `muse-image-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `muse-spark-1.2` | Go (Paid) | 📋 Fallback | Plan, Review | 66.0 | 59.3 | 83.0 | 55.0 | 74.0 | $1.25 | $4.25 | $2 | 33.0 |
| `muse-spark-1.3` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 67.2 | 64.0 | 89.7 | 75.6 | — | $1.25 | $4.25 | $2 | 33.6 |
| `muse-video-2.0` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `muse-wonder-1.0` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 71.4 | 56.9 | 90.6 | 71.3 | — | $4 | $20 | $8 | 8.9 |
| `nemotron-3.5-lightning-free` | Free | 📋 Fallback | Triage, Docs | 45.0 | 36.2 | 58.0 | 5.0 | 72.0 | Free | Free | Free | — |
| `nemotron-3.5-super-vl` | Go (Paid) | 📋 Fallback | Plan, Review | 51.5 | 65.5 | 78.8 | 55.0 | 71.0 | $0.15 | $0.5 | $0.2375 | 216.8 |
| `nemotron-3.5-super-vl-free` | Free | 📋 Fallback | Plan, Review | 51.5 | 65.5 | 78.8 | 55.0 | 71.0 | Free | Free | Free | — |
| `openrouter/antdigital/lingdt-decision-fast-1.0:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/baidu/ernie-5.5-flash-preview:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/cohere/north-mini-code:free` | Free | 📋 Fallback | Triage, Docs | 32.0 | 35.0 | 38.0 | 5.0 | 40.0 | Free | Free | Free | — |
| `openrouter/google/gemma-4-26b-a4b-it:free` | Free | 📋 Fallback | Design, image | 37.6 | 33.1 | 35.8 | 40.0 | 34.6 | Free | Free | Free | — |
| `openrouter/google/gemma-4-31b-it:free` | Free | ✅ LiveBench | Triage, Docs | 62.4 | 48.1 | 65.2 | 47.5 | 71.6 | Free | Free | Free | — |
| `openrouter/google/lyria-4` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/inclusionai/ling-3.2-flash:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/liquid/lfm-3-1.7b:free` | Free | 📋 Fallback | Plan, Review | 33.1 | 25.4 | 40.0 | 5.0 | 34.1 | Free | Free | Free | — |
| `openrouter/meta/muse-ember-1.1:free` | Free | ✅ LiveBench v2 | Plan, Review | 70.4 | 56.8 | 90.6 | 70.7 | — | Free | Free | Free | — |
| `openrouter/nace-ai/drex-max` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/nace-ai/drex-max-finance` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/nace-ai/drex-v1.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/nace-ai/drex-v2.0` | Go (Paid) | 📋 Fallback | Plan, Review | 61.6 | 30.0 | 61.6 | 5.0 | 50.0 | — | — | — | — |
| `openrouter/nvidia/nemotron-3-embed-1b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | Free | 📋 Fallback | Plan, Review | 32.9 | 31.9 | 40.0 | 40.0 | 35.7 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | Free | ✅ LiveBench | Triage, Docs | 50.7 | 56.5 | 42.9 | 36.5 | 62.5 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-decision-8b:free` | Free | 📋 Fallback | Plan, Review | 66.4 | 30.0 | 66.4 | 5.0 | 50.0 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-embed-1b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-embed-8b:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-lightning:free` | Free | 📋 Fallback | Triage, Docs | 45.0 | 36.2 | 58.0 | 5.0 | 72.0 | Free | Free | Free | — |
| `openrouter/nvidia/nemotron-3.5-super-vl:free` | Free | 📋 Fallback | Plan, Review | 51.5 | 65.5 | 78.8 | 55.0 | 71.0 | Free | Free | Free | — |
| `openrouter/openrouter/free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/parallel/decisions-fast` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/particle-ai/particle-1:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/perplexity/pplx-decider-flash-v1.3:free` | Free | 📋 Fallback | Plan, Review | 64.1 | 30.0 | 64.1 | 40.0 | 50.0 | Free | Free | Free | — |
| `openrouter/perplexity/pplx-decider-v1.3:free` | Free | 📋 Fallback | Plan, Review | 70.4 | 30.0 | 70.4 | 40.0 | 50.0 | Free | Free | Free | — |
| `openrouter/recursive/flint-v1.0:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/recursive/flint-v1.1:free` | Free | 📋 Fallback | UITest, APITest | 66.0 | 75.0 | 72.0 | 5.0 | 68.0 | Free | Free | Free | — |
| `openrouter/respan/span-01-lite` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/respan/span-01-lite:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/scaledown/toolcall-fast:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/scaledown/toolcall:free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `openrouter/thinkingmachines/inkling-2-small:free` | Free | ✅ LiveBench v2 | Plan, Review | 65.1 | 69.8 | 87.1 | 65.9 | — | Free | Free | Free | — |
| `openrouter/z-ai/glm-5.3:free` | Free | ✅ LiveBench | Plan, Review | 68.7 | 62.5 | 74.0 | 63.6 | 65.0 | Free | Free | Free | — |
| `openrouter/~google/gemini-hydrogen-latest` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `openrouter/~unbiased/pareto-latest` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `orcarouter/deepseek/deepseek-v4-flash-free` | Free | ✅ LiveBench | Plan, Review | 66.1 | 50.3 | 73.1 | 46.9 | 69.4 | Free | Free | Free | — |
| `orcarouter/orcarouter/auto` | Free | ✅ LiveBench | Plan, Review | 75.1 | 60.7 | 84.9 | 66.5 | 70.7 | Free | Free | Free | — |
| `orcarouter/orcarouter/free` | Free | ❌ Missing | — | — | — | — | — | — | Free | Free | Free | — |
| `orcarouter/tencent/hy3-free` | Free | 📋 Fallback | Plan, Review | 54.0 | 55.0 | 60.0 | 8.0 | 58.0 | Free | Free | Free | — |
| `orcarouter/z-ai/glm-5.3-flash-free` | Free | ✅ LiveBench v2 | Plan, Review | 63.6 | 63.4 | 77.6 | 73.7 | — | Free | Free | Free | — |
| `qwen3-embedding-8b` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.01 | $0 | $0.0075 | — |
| `qwen3.5-plus` | Go (Paid) | 📋 Fallback | Plan, Review | 58.0 | 52.0 | 62.0 | 42.0 | 60.0 | $0.2 | $1.2 | $0.45 | 128.9 |
| `qwen3.6-plus` | Go (Paid) | ✅ LiveBench | Plan, Review | 69.0 | 56.1 | 77.0 | 52.5 | 67.7 | $0.5 | $3 | $1.125 | 61.3 |
| `qwen3.7-plus` | Go (Paid) | 📋 Fallback | Plan, Triage | 66.0 | 62.0 | 72.0 | 62.0 | 72.0 | $0.4 | $1.6 | $0.7 | 94.3 |
| `qwen3.8-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 62.9 | 59.0 | 86.0 | 60.0 | 81.3 | $0.15 | $0.47 | $0.23 | 273.5 |
| `qwen3.8-max` | Go (Paid) | 📋 Fallback | UITest, APITest | 65.3 | 67.4 | 64.1 | 65.7 | 60.8 | $2 | $6 | $3 | 21.8 |
| `qwen3.8-omni-flash` | Go (Paid) | 📋 Fallback | Plan, Review | 59.0 | 60.8 | 82.0 | 64.9 | 55.5 | $0.113 | $0.382 | $0.1803 | 327.2 |
| `qwen4-max` | Go (Paid) | ✅ LiveBench v2 | Plan, Review | 73.4 | 47.1 | 92.2 | 79.4 | — | $1.5 | $4.5 | $2.25 | 32.6 |
| `seedance-2.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `seedance-2.5-flash` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `seedream-5.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `sonic-3` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $65 | — | — | — |
| `step-5` | Go (Paid) | 📋 Fallback | UITest, APITest | 72.4 | 76.3 | 68.6 | 40.0 | 65.0 | $1 | $2.7 | $1.425 | 50.8 |
| `subq-savant-1.4` | Go (Paid) | 📋 Fallback | Plan, Review | 65.0 | 72.0 | 85.0 | 45.0 | 65.0 | $0.1 | $0.5 | $0.2 | 325.0 |
| `subq-savant-1.5` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.1 | $0.5 | $0.2 | — |
| `text-embedding-3-large` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.13 | $0 | $0.0975 | — |
| `text-embedding-3-small` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | $0.02 | $0 | $0.015 | — |
| `veo-3.1` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
| `veo-3.1-fast` | Go (Paid) | ❌ Missing | — | — | — | — | — | — | — | — | — | — |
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
