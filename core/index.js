'use strict';

/**
 * Shared pure decision core — single canonical source.
 *
 * Vendored into ...
 */

const modelRef = require('./model-ref');
const freeQuota = require('./free-quota');
const probe = require('./probe');
const budget = require('./budget');
const lookup = require('./lookup');
const routing = require('./routing');
const catalog = require('./catalog');
const chain = require('./chain');
const registry = require('./registry');
const failover = require('./failover');
const exclusionLog = require('./exclusion-log');


// Surface duplicate-export collisions instead of silently overwriting.
const __coreModules = [
  ['model-ref', modelRef],
  ['free-quota', freeQuota],
  ['probe', probe],
  ['budget', budget],
  ['lookup', lookup],
  ['routing', routing],
  ['catalog', catalog],
  ['chain', chain],
  ['registry', registry],
  ['failover', failover],
  ['exclusion-log', exclusionLog],
];
const __seen = new Map();
for (const [name, mod] of __coreModules) {
  for (const key of Object.keys(mod)) {
    if (__seen.has(key) && __seen.get(key) !== mod[key]) {
      throw new Error(`core/index.js: duplicate export '${key}' differs between modules`);
    }
    __seen.set(key, mod[key]);
  }
}

module.exports = {
  // model-ref
  normModelName: modelRef.normModelName,
  splitModelRefStrict: modelRef.splitModelRefStrict,
  // free-quota
  ACCESS_DISABLED_RE: freeQuota.ACCESS_DISABLED_RE,
  BALANCE_EXHAUSTED_RE: freeQuota.BALANCE_EXHAUSTED_RE,
  DEPRECATED_MODEL_RE: freeQuota.DEPRECATED_MODEL_RE,
  EXHAUST_BODY_RE: freeQuota.EXHAUST_BODY_RE,
  EXPLICIT_REFUSAL_FLOOR: freeQuota.EXPLICIT_REFUSAL_FLOOR,
  FREE_RATE_LIMIT_TTL_MS: freeQuota.FREE_RATE_LIMIT_TTL_MS,
  INVALID_OUTPUT_RE: freeQuota.INVALID_OUTPUT_RE,
  INVALID_REQUEST_RE: freeQuota.INVALID_REQUEST_RE,
  MODEL_MISSING_RE: freeQuota.MODEL_MISSING_RE,
  MODEL_UNAVAILABLE_RE: freeQuota.MODEL_UNAVAILABLE_RE,
  PROTOCOL_MISMATCH_RE: freeQuota.PROTOCOL_MISMATCH_RE,
  QUOTA_BODY_RE: freeQuota.QUOTA_BODY_RE,
  RATE_LIMIT_BODY_RE: freeQuota.RATE_LIMIT_BODY_RE,
  RATE_LIMIT_MESSAGE_RE: freeQuota.RATE_LIMIT_MESSAGE_RE,
  REFUSAL_RE: freeQuota.REFUSAL_RE,
  SHARED_RATE_LIMIT_TTL_MS: freeQuota.SHARED_RATE_LIMIT_TTL_MS,
  UNAVAILABLE_MODEL_RE: freeQuota.UNAVAILABLE_MODEL_RE,
  UPSTREAM_ERROR_BODY_RE: freeQuota.UPSTREAM_ERROR_BODY_RE,
  classifyFreeExhaustion: freeQuota.classifyFreeExhaustion,
  classifyFreeFailure: freeQuota.classifyFreeFailure,
  classifyModelMissing: freeQuota.classifyModelMissing,
  explicitRefusalCapable: freeQuota.explicitRefusalCapable,
  isExplicitRefusal: freeQuota.isExplicitRefusal,
  isFreeModelRef: freeQuota.isFreeModelRef,
  isInvalidOutput: freeQuota.isInvalidOutput,
  isInvalidRequest: freeQuota.isInvalidRequest,
  isProtocolMismatch: freeQuota.isProtocolMismatch,
  isRateLimitSignal: freeQuota.isRateLimitSignal,
  isRefusal: freeQuota.isRefusal,
  mismatchHaystack: freeQuota.mismatchHaystack,
  // probe
  classifyFreeProbe: probe.classifyFreeProbe,
  goWindowsExhausted: probe.goWindowsExhausted,
  isSessionGate: probe.isSessionGate,
  parseGoUsageWindows: probe.parseGoUsageWindows,
  // budget
  rankedCost: budget.rankedCost,
  selectWithinBudget: budget.selectWithinBudget,
  // lookup
  entryFor: lookup.entryFor,
  normalizeThink: lookup.normalizeThink,
  toWireEffort: lookup.toWireEffort,
  // routing
  FREE_QUOTA_FILE: routing.FREE_QUOTA_FILE,
  FREE_QUOTA_TTL_MS: routing.FREE_QUOTA_TTL_MS,
  GLOBAL_CONFIG_PATHS: routing.GLOBAL_CONFIG_PATHS,
  MODELSELECT_CONFIG_PATH: routing.MODELSELECT_CONFIG_PATH,
  MODEL_CACHE_FILE: routing.MODEL_CACHE_FILE,
  PREFERENCES_PATH: routing.PREFERENCES_PATH,
  ROUTING_PATH: routing.ROUTING_PATH,
  SETTINGS_PATH: routing.SETTINGS_PATH,
  TASK_TYPES_CACHE_FILE: routing.TASK_TYPES_CACHE_FILE,
  VIRTUAL_ID_RE: routing.VIRTUAL_ID_RE,
  VIRTUAL_SMALL_REF: routing.VIRTUAL_SMALL_REF,
  autoPreferenceOf: routing.autoPreferenceOf,
  buildDesired: routing.buildDesired,
  concreteModelRef: routing.concreteModelRef,
  findPluginOptions: routing.findPluginOptions,
  firstPaidModel: routing.firstPaidModel,
  freeQuotaFresh: routing.freeQuotaFresh,
  isFreeModelString: routing.isFreeModelString,
  isSmallModelVirtualRef: routing.isSmallModelVirtualRef,
  isVirtualModelRef: routing.isVirtualModelRef,
  latchEntries: routing.latchEntries,
  latchKeyApplies: routing.latchKeyApplies,
  latchPredicate: routing.latchPredicate,
  mergeCategories: routing.mergeCategories,
  mergePreferencesOverrides: routing.mergePreferencesOverrides,
  mergeSettingsOverrides: routing.mergeSettingsOverrides,
  normalizeModelselectConfig: routing.normalizeModelselectConfig,
  parseJsonLenient: routing.parseJsonLenient,
  pickSideRef: routing.pickSideRef,
  sanitizeOverrideUpdates: routing.sanitizeOverrideUpdates,
  splitModelRef: routing.splitModelRef,
  stableStringify: routing.stableStringify,
  syncRouting: routing.syncRouting,
  // catalog
  MODEL_TYPES: catalog.MODEL_TYPES,
  bareModelName: catalog.bareModelName,
  canonicalModel: catalog.canonicalModel,
  catalogRows: catalog.catalogRows,
  classOf: catalog.classOf,
  effectiveLimit: catalog.effectiveLimit,
  flattenInventoryRows: catalog.flattenInventoryRows,
  indexCatalog: catalog.indexCatalog,
  normalizeModelTypes: catalog.normalizeModelTypes,
  providerSlug: catalog.providerSlug,
  rowKey: catalog.rowKey,
  rowsForModel: catalog.rowsForModel,
  // chain
  TIER_CLASSES: chain.TIER_CLASSES,
  buildChain: chain.buildChain,
  exclusionReason: chain.exclusionReason,
  hasKey: chain.hasKey,
  keysIn: chain.keysIn,
  isAllowedProvider: chain.isAllowedProvider,
  latched: chain.latched,
  modelPresent: chain.modelPresent,
  nextCandidate: chain.nextCandidate,
  normalizeRef: chain.normalizeRef,
  partitionTiers: chain.partitionTiers,
  protocolCompatible: chain.protocolCompatible,
  providerState: chain.providerState,
  rankedModels: chain.rankedModels,
  refKey: chain.refKey,
  sortRows: chain.sortRows,
  supportsMedia: chain.supportsMedia,
  withinBudget: chain.withinBudget,
  withinContext: chain.withinContext,
  withinSpend: chain.withinSpend,
  // registry
  V2_SCHEMA_VERSION: registry.V2_SCHEMA_VERSION,
  buildV2Chain: registry.buildV2Chain,
  compareVariants: registry.compareVariants,
  excludedVariants: registry.excludedVariants,
  modelEntry: registry.modelEntry,
  poolVariants: registry.poolVariants,
  rankVariants: registry.rankVariants,
  registryModels: registry.registryModels,
  taskEntryV2: registry.taskEntryV2,
  taskTableV2: registry.taskTableV2,
  variantRows: registry.variantRows,
  // failover
  decideFailover: failover.decideFailover,
  decideIntercept: failover.decideIntercept,
  default: failover.default,
  isGenericFailureReason: failover.isGenericFailureReason,
  mergeFailureReason: failover.mergeFailureReason,
  // exclusion-log
  EXCLUSION_BODY_MAX: exclusionLog.EXCLUSION_BODY_MAX,
  EXCLUSION_DEFAULT_TTL_MS: exclusionLog.EXCLUSION_DEFAULT_TTL_MS,
  EXCLUSION_GATE_LABELS: exclusionLog.EXCLUSION_GATE_LABELS,
  EXCLUSION_LOG_BASENAME: exclusionLog.EXCLUSION_LOG_BASENAME,
  EXCLUSION_LOG_FILE: exclusionLog.EXCLUSION_LOG_FILE,
  EXCLUSION_MAX_EVENTS: exclusionLog.EXCLUSION_MAX_EVENTS,
  EXCLUSION_MAX_REFS: exclusionLog.EXCLUSION_MAX_REFS,
  EXCLUSION_MESSAGE_MAX: exclusionLog.EXCLUSION_MESSAGE_MAX,
  exclusionEntries: exclusionLog.exclusionEntries,
  exclusionFor: exclusionLog.exclusionFor,
  exclusionGateLabel: exclusionLog.exclusionGateLabel,
  formatExclusionLog: exclusionLog.formatExclusionLog,
  recordExclusionEntry: exclusionLog.recordExclusionEntry,
  redactLog: exclusionLog.redactLog,
};
