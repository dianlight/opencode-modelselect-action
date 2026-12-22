# Tasks

## 1. Hub client

- [ ] 1.1 Feature-detect the machine hub in the service and expose a request function returning the decrypted answer. Verify: unit test with a stub host returns the answer, and with an old host returns null.
- [ ] 1.2 Hand the answer only to the spawned command's environment, never argv or files. Verify: a test inspects the spawn options.

## 2. Precedence and fallback

- [ ] 2.1 Resolve secrets in order hub > persisted write-only token > environment, and document it. Verify: three tests, one per source.
- [ ] 2.2 On unattended runs or older hosts keep the persisted token and the reload path. Verify: a test with no hub answer uses the persisted token.

## 3. Privacy

- [ ] 3.1 Ensure the secret never appears in logs, status or errors. Verify: a failing-command test greps the output for the value.

## 4. Docs

- [ ] 4.1 Update `README.md` and the `secret-in-memory-execution` notes with the hub path. Verify: docs state the precedence and the paired-machine requirement.
