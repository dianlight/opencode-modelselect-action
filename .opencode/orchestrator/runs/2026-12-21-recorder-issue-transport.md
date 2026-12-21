# run: recorder-issue-transport   status: active
request: Automate recorder proposals from any project via a GitHub issue, with owner-only hash-bound approval and maintenance PR containing provisional scores requiring secondary-source citation — acceptance: recorder done --issue creates labeled issue with YAML+sha256 from user's gh auth, workflow accepts only OWNER approval matching current hash, validator gates schema, PR only (never direct config push)
base: main @ 43f794261762e3326658e244d4f07d9cb554c78d
| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| issue-transport | implementation | pending | complex | session-default |  |  |  | 0 |  |
| proposal-validator | implementation | normal | session-default |  |  |  |  | 0 |  |
| proposal-workflow | implementation | complex | session-default |  |  |  | 0 | proposal-validator |
| docs-and-sync | implementation | normal | session-default |  |  |  | 0 | issue-transport,proposal-workflow |
## Decisions
- 2026-12-21: issue transport uses the user's existing `gh` auth (no token in plugin), explicit `--issue` opt-in, sha256-bound owner-comment approval, PR-only application with PROVISIONAL comment + secondary-source citation requirement.
- 2026-12-21: new workflow is repo-local, documented in .github/sync.yml like other repo-local workflows (no downstream sync).
## Findings & risks
- Approval hash must cover the current issue body; editing the body after approval invalidates it.
- Plugin must never log gh output containing credentials; temp body file lives in cache dir and is removed.
