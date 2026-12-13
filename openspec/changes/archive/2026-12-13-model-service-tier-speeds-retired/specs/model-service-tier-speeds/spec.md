# Spec Delta

## REMOVED Requirements

### Requirement: Remembered speeds
**Reason**: OpenCode `2.4.6` removed the experimental `model_speeds` flag, `/speed`
and `/fast` commands, and the speed selector, so the host no longer exposes
remembered service-tier speeds.
**Migration**: Resolve the canonical model id and keep thinking variants; do not
expect a host-remembered speed for a tier.

### Requirement: No synthetic rows
**Reason**: With the speed surface removed, there are no host speeds to align
picker rows with. The canonical-id rule remains covered by
`provider-model-selection`.
**Migration**: Keep canonical ids and the existing variant overlay; never append
tier suffixes to a model id.
