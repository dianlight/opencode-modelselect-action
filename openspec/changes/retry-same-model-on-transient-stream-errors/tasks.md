# Tasks

## 1. Buffer-and-forward in streaming response path

- [ ] 1.1 Add `maxBufferedStreamBytes` option to `startProxy` (default 4 * 1024 * 1024)
- [ ] 1.2 Implement chunk buffering: collect upstream chunks in `Buffer[]` instead of forwarding immediately
- [ ] 1.3 On terminal event: forward all buffered chunks to client, clear buffer
- [ ] 1.4 On broken stream: discard buffer, signal retry
- [ ] 1.5 If buffer exceeds limit: switch to immediate-forward, log warning, disable retry for this attempt

## 2. Same-model retry in walk loop

- [ ] 2.1 Add `streamRetryCount` Map (ref -> retries used)
- [ ] 2.2 On `invalid-output` verdict: check retry count; if < 1, increment, pop from `tried`, decrement `statelessAt`, `continue`
- [ ] 2.3 On `invalid-output` verdict after 1 retry: advance normally (current behavior)
- [ ] 2.4 Check downstream abort signal before retry; terminate walk if aborted

## 3. Verification

- [ ] 3.1 Add sim scenario: broken stream on candidate 1 → retry same candidate → success
- [ ] 3.2 Add sim scenario: broken stream on candidate 1 twice → advance to candidate 2
- [ ] 3.3 Add sim scenario: buffer exceeds limit → immediate-forward, no retry
- [ ] 3.4 Run `npm run sim` and `npm test`
- [ ] 3.5 Update `docs/routing-flow.md` with retry step