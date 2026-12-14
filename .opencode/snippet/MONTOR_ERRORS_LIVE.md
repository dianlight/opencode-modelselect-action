Monitor the Modelselect virtual models across OpenCode, OpenChamber and the plugin for this session, using live logs and events.

Surfaces:
1. opencode: ~/.local/share/opencode/log/opencode.log (modelselect lines, "chain failover", "Failed to drain Session", "failed to warm session").
2. OpenChamber: ~/Library/Logs/OpenChamber/{main,server}.log (auto-small timeouts, session-assist 504s).
3. plugin: .opencode/.modelselect-cache/exclusion-log.json plus status-/delivery-/auto-origin-<sessionId>.json (latch kinds, exclusion reasons, pick reuse). Cache files are per project.

What "works as expected" means:
- modelselect/auto-* resolves to a concrete model and the request succeeds.
- Failover walks the chain, skips latched refs, and never relays a truncated stream as success.
- auto-small succeeds whenever any candidate in its chain can respond.
- A latched (quota/auth) ref is not dispatched again and its latch TTL does not slide.
- A 200 stream without finish_reason is treated as a wire/conversion defect until proven upstream.

Rules:
- Monitoring is read-only; do not edit code.
- On a misbehaving virtual model: qualify the evidence (session id, timestamps, exact error strings), then dispatch one subagent per distinct defect to find the root cause and minimal correction. Require file:line evidence and a sim scenario; no edits without my explicit approval.
- While a subagent runs, keep monitoring; never poll it.
- Report each finding with: symptom, evidence, expected vs bug, confidence, proposed correction, overlap with existing subagents.
- Make passes incremental: compare counts and newest timestamps against the previous pass instead of re-reading whole logs.
- Stop and ask before applying fixes or committing.

Start with a baseline pass, give me a short status, then keep doing passes on each wake-up while subagents work. Track these known failure classes: truncated streams, Responses continuation 400s, auto-small timeouts, stale latched picks.