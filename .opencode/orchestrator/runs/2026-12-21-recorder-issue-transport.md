# run: recorder-issue-transport   status: done
request: Automate recorder proposals from any project via a GitHub issue, with owner-only hash-bound approval and maintenance PR containing provisional scores requiring secondary-source citation — acceptance: recorder done --issue creates labeled issue with YAML+sha256 from user's gh auth, workflow accepts only OWNER approval matching current hash, validator gates schema, PR only (never direct config push)
base: main @ 43f794261762e3326658e244d4f07d9cb554c78d
| id | kind | status | complexity | model | session | worktree/branch | validated_commit | rounds | depends_on |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| issue-transport | implementation | done | complex | session-default | ses_d671c4313ffewRSRbAdg84w6dO | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/issue-transport / feature/issue-transport | 5331a48b65c5f533839f1752cc97714b77070428 | 3 |  |
| proposal-validator | implementation | done | normal | session-default | ses_d671c0894ffevd3m9QNdbniVm5 | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/proposal-validator / feature/proposal-validator | 3eceb0cfd007cfee54e7671334cdd0673fa6c4c9 | 2 |  |
| proposal-workflow | implementation | done | complex | session-default | ses_d670e04dcffeeHwX5Mni7Tb72m | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/proposal-workflow / feature/proposal-workflow | 70f5d2a5fc58220b2acb904cb202e58f6f45462d | 0 | proposal-validator |
| docs-and-sync | implementation | done | normal | session-default | ses_d6706ab66ffeRDNIzp5rjItBLE | /private/var/folders/_n/6b7jwbns0d99ps9k6g54pqs00000gn/T/opencode/docs-and-sync / feature/docs-and-sync | a1f9f287b57cde2a2f42f1cb16d591d0e5147673 | 0 | issue-transport,proposal-workflow |
## Decisions
- 2026-12-21: issue transport uses the user's existing `gh` auth (no token in plugin), explicit `--issue` opt-in, sha256-bound owner-comment approval, PR-only application with PROVISIONAL comment + secondary-source citation requirement.
- 2026-12-21: new workflow is repo-local, documented in .github/sync.yml like other repo-local workflows (no downstream sync).
Integration: main @ 2c0b535999ac6ab776fcb95e94704d4493f7ac78; simplification accefc97339089b15376f8492c9ff3f19d6d6b93.
Cross-component check: plugin-generated issue body + OWNER comment validated ok by scripts/recorder_proposal.py.
Final verification: plugin 566/566, sim 172/172, action 131/131, python 28/28, lint-python/yaml clean.
## Findings & risks
- Approval hash must cover the current issue body; editing the body after approval invalidates it.
- Plugin must never log gh output containing credentials; temp body file lives in cache dir and is removed.
- docs sub-agent edited the main checkout instead of its worktree (large unintended routing-flow truncation); restored main from HEAD and integrated its worktree commit only. Watch session move for doc agents.
- Approval hash contract: plugin normalizes trailing newlines to exactly one and hashes that text; validator hashes the fenced block as extracted — verified end-to-end.
