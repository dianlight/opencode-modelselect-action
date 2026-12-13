# Proposal

## Why

The proxy relays caller headers to whichever upstream a failover candidate
selects. Inbound `authorization`, `cookie`, `x-api-key` and `api-key` headers
therefore travel to a different provider than the one they belong to, and an
inbound header can even clobber the captured provider header (`getUpstream`)
or the provider token. Credentials must never cross providers.

## What Changes

- Strip inbound credential headers (`authorization`, `proxy-authorization`,
  `cookie`, `cookie2`, `x-api-key`, `api-key`, plus credential-shaped names
  such as `x-auth-token` or `x-goog-api-key`) before forwarding, extending the
  existing skip list.
- Apply captured provider headers after caller headers, so the provider's own
  auth/config always wins and a caller header can no longer clobber it.
- Resolve the bearer token per candidate: `getToken(providerID)`.
- Keep the header contract a credential denylist rather than a full
  allowlist: the proxy fronts arbitrary OpenAI/Anthropic/Google-compatible
  providers with their own protocol headers, so a strict allowlist would
  silently drop headers the driver or host sends. Credential-shaped names are
  the boundary (documented next to the skip list in `plugin/src/proxy.js`).

## Out of Scope

- Provider auth storage or refresh (the plugin's existing token resolution).
- Changing which provider-specific headers an upstream needs; captured
  headers are still forwarded.
- Protocol translation of auth (e.g. synthesizing `x-api-key` from a bearer
  token) for upstreams that expect a different auth header shape.

## Capabilities

### New Capabilities

- `proxy-credential-isolation`: caller credentials never reach an upstream,
  and each upstream authenticates with its own provider credentials.

### Modified Capabilities

(none)

## Impact

- `plugin/src/proxy.js`, `plugin/test/proxy.test.js`, sim scenarios.

## Minimum OpenChamber SDK version

(none: header handling is internal to the proxy and independent of the host
version)
