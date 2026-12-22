# Design

## Context

See `proposal.md` - Why. The relevant current mechanics:

- `forceFailoverRetry` (`plugin/src/v2.js`) treats a session with a rosetta
  auto-origin as virtual even when the host model is concrete, and its rosetta
  branch writes a virtual pick + `event.decision.retry` without calling
  `switchModel` (the session model "never moves" assumption).
- The prompt-boundary restore only returns to the anchor when
  `autoOrigin.pendingReturn && autoOrigin.concrete && sameModelRef(event.model,
  autoOrigin.concrete)`. An external switch records neither `concrete` nor
  `pendingReturn`, so it is never restored; the rosetta origin is also never
  cleared for a concrete `event.model`.
- The catalog-miss recovery already demonstrates the safe restore pattern:
  `switchModel` back to `modelselect/<anchor>` before re-resolving.
- `persistAutoFailSoft` records `concrete`/`pendingReturn` provenance for a
  landed concrete turn, which the prompt restore consumes.

## Goals / Non-Goals

**Goals:**

- Make a rosetta session recover when its host model was switched outside
  modelselect, without an unbounded retry loop on the switched model.
- Keep the rosetta origin and its translation semantics when recovery is
  possible.
- Keep the failover report truthful about what is actually dispatched.

**Non-Goals:**

- Changing OpenChamber's fallback feature or detecting the switch event
  itself.
- Changing chain ranking, latches, or translation.
- Overriding a user's deliberate model choice on an ordinary (unarmed) turn.

## Decisions

1. **Detect divergence at retry time, inside `forceFailoverRetry`.**
   Condition: rosetta auto-origin active, `event.model` is concrete and not a
   virtual ref, and `autoOrigin.concrete` is absent or differs from the event
   model. Alternative considered: subscribe to model-switch events - rejected,
   the retry hook is where the loop must terminate anyway and it already has
   the host model.

2. **Restore the anchor first.** Call
   `ctx.session.switchModel({ model: { providerID: 'modelselect', id:
   autoOrigin.origin } })`, mark the session virtual, and continue the normal
   rosetta failover. Rationale: translation + chain walking live behind the
   virtual proxy; persisting a concrete model abandons rosetta semantics.
   Alternative considered: always switch to the next candidate - rejected as
   the primary path for the same reason.

3. **Persist the candidate only as a last resort.** If the anchor restore
   throws, take the explicit-model path for the resolved candidate:
   `switchModel` once, `persistAutoFailSoft(sessionID, origin, pick)`, write
   status with `anchor: null`, and retry once. The next prompt's existing
   restore then returns to the anchor after a successful turn. Alternative
   considered: surface the error without switching - rejected while a live
   candidate exists and the host would otherwise keep retrying a dead model.

4. **One reconciliation per episode.** A per-session guard (cleared on the next
   prompt, like `protocolRetry`) allows at most one anchor restore and one
   concrete switch, so a host that keeps switching back cannot create a loop.

5. **Report after the outcome is known.** `emitFailoverReport` receives the
   candidate as `nextRef` only when the anchor restore succeeded or the
   concrete switch landed; otherwise it reports exclusions with no using
   clause. The existing episode signature dedupe stays.

6. **Never clear the rosetta origin on divergence.** The prompt-boundary
   takeover rule already excludes rosetta; the fix supplies the missing
   provenance instead of reinterpreting a bare concrete model.

## Risks / Trade-offs

- Fighting a deliberate user pick → reconcile only while a classified failure
  has armed failover; ordinary turns are untouched.
- Host keeps switching back to the fallback → one attempt per episode plus the
  existing `MAX_FAILOVER_ATTEMPTS` cap bounds the loop.
- Duplicate/noisy failover lines → the outcome-aware emission reuses the
  episode signature dedupe.
- Status showing a model that did not run → status is written only after a
  landed switch (anchor or concrete).
