# Spec Delta

## ADDED Requirements

### Requirement: Capability floor

The extension SHALL declare `contributes.providerAccounts` and SHALL use
`providerAccounts.list` and `providerAccounts.activate` only on hosts with
`@openchamber/sdk` `2.8.3-canary.20261204.47` or newer, stable `>=2.8.3`.

#### Scenario: Host below the floor

- **WHEN** the host does not provide `providerAccounts`
- **THEN** the extension keeps the current quota rows
- **AND** it makes no provider account call

#### Scenario: Approved host

- **WHEN** the user has approved the declared capability on a supported host
- **THEN** the service may list and activate accounts for providers it reports

### Requirement: Account list contains no credentials

The service SHALL use only the projected account fields (`id`, `label`, `plan`,
`active`) and SHALL NOT read, cache, or display a key or token.

#### Scenario: Accounts are listed

- **WHEN** the service calls `providerAccounts.list`
- **THEN** each reported provider carries its stored accounts with label, plan,
  and active state
- **AND** no credential value enters the view model or plugin status

#### Scenario: Provider has no stored accounts

- **WHEN** a quota provider reports no accounts
- **THEN** its quota row behaves exactly as before this change

### Requirement: Conditional activation

The service SHALL send the observed active account id as
`expectedActiveAccountId` on every activation and SHALL NOT retry a stale
result.

#### Scenario: Activation lands

- **WHEN** the active account has not changed since the last read
- **THEN** `providerAccounts.activate` switches the provider to the chosen account
- **AND** the service adopts the returned provider state

#### Scenario: Host moved the account first

- **WHEN** `activate` returns `stale`
- **THEN** the service refreshes the account list
- **AND** it does not write the same switch again

### Requirement: Free-to-paid transition uses the shared queue

When a free candidate exhausts its quota and the task escalates to a paid
variant, the account decision and the tier transition SHALL go through one
write sequence; a stale or refused switch SHALL leave failover in charge.

#### Scenario: Free quota exhausts with a second account available

- **WHEN** a free candidate is quota-limited and the same provider has another
  account
- **THEN** the service decides the account under one observed snapshot
- **AND** the turn continues through the normal paid-variant failover path

#### Scenario: Account switch is stale during escalation

- **WHEN** the host's limit failover changes the account during the transition
- **THEN** the plugin records `account-switch-stale` in the failover report
- **AND** routing proceeds without a second activation

### Requirement: Outcome is reported, not persisted

An account switch SHALL appear in session status and the failover report as an
outcome, and SHALL NOT be stored as a model pick, override, or virtual anchor.

#### Scenario: Switch succeeds

- **WHEN** an account activation lands during a turn
- **THEN** the status and failover report name the provider and outcome
- **AND** the next prompt resolves through the same virtual anchor

#### Scenario: Switch is declined

- **WHEN** an activation is stale or unavailable
- **THEN** the report names the reason and the routing path that took over
