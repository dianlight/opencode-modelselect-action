'use strict';

/**
 * Plugin adapter: boots the real plugin module in a child process against a
 * fake OpenCode v2 host (hook registry, switchModel, synthetic, prompt),
 * with the scenario's cache seeds and options. The child prints one JSON
 * line; the adapter shapes it into a result.
 */

const { execFile } = require('node:child_process');
const path = require('node:path');

const RUNNER = path.join(__dirname, '..', 'engine', 'plugin-runner.cjs');

function run(scenario, ctx) {
  const file = scenario.__file;
  return new Promise((resolve) => {
    execFile('node', [RUNNER, file], { cwd: ctx.world.root }, (err, stdout, stderr) => {
      let payload = {};
      const line = String(stdout || '').split('\n').find((l) => l.startsWith('SIMRESULT'));
      if (line) {
        try { payload = JSON.parse(line.slice('SIMRESULT'.length)); } catch { payload = {}; }
      }
      resolve({
        exit: err ? (err.code ?? 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        seen: payload.seen || {},
        error: payload.error || null,
        calls: ctx.net ? ctx.net.calls : [],
        fsRoot: ctx.world.root,
      });
    });
  });
}

function verify(scenario, result) {
  const failures = [];
  const e = scenario.expect?.plugin || {};
  const seen = result.seen || {};
  if (e.noSwitch && seen.switched !== undefined) {
    failures.push(`switchModel should not fire, got ${JSON.stringify(seen.switched)}`);
  }
  if (e.promptTextContains && !(result.seen.promptText || '').includes(e.promptTextContains)) {
    failures.push(`prompt text ${JSON.stringify(result.seen.promptText)} missing ${JSON.stringify(e.promptTextContains)}`);
  }
  if (e.promptTextEquals !== undefined && result.seen.promptText !== e.promptTextEquals) {
    failures.push(`prompt text ${JSON.stringify(result.seen.promptText)} != ${JSON.stringify(e.promptTextEquals)}`);
  }
  if (e.promptTextNot && (result.seen.promptText || '').includes(e.promptTextNot)) {
    failures.push(`prompt text should not contain ${JSON.stringify(e.promptTextNot)}`);
  }
  const syntheticText = (seen.synthetics || []).map((s) => s.text || '').join('\n');
  if (e.syntheticContains && !syntheticText.includes(e.syntheticContains)) {
    failures.push(`synthetic text ${JSON.stringify(syntheticText)} missing ${JSON.stringify(e.syntheticContains)}`);
  }
  if (e.syntheticTextNot && syntheticText.includes(e.syntheticTextNot)) {
    failures.push(`synthetic text should not contain ${JSON.stringify(e.syntheticTextNot)}`);
  }
  for (const want of [].concat(e.syntheticAllContains || [])) {
    if (!syntheticText.includes(want)) {
      failures.push(`synthetic text ${JSON.stringify(syntheticText)} missing ${JSON.stringify(want)}`);
    }
  }
  if (e.syntheticCount !== undefined && (seen.synthetics || []).length !== e.syntheticCount) {
    failures.push(`synthetic messages ${(seen.synthetics || []).length} != ${e.syntheticCount}`);
  }
  if (e.contextModel && JSON.stringify(result.seen.contextModel) !== JSON.stringify(e.contextModel)) {
    failures.push(`context event model mutated: ${JSON.stringify(result.seen.contextModel)} != ${JSON.stringify(e.contextModel)}`);
  }
  for (const [k, v] of Object.entries(e.headers || {})) {
    if (!String(result.seen.headers?.[k] || '').includes(v)) failures.push(`header ${k}=${JSON.stringify(result.seen.headers?.[k])} does not include ${v}`);
  }
  const httpSteps = seen.httpSteps || [];
  const lastHttpStep = httpSteps.length ? httpSteps[httpSteps.length - 1] : null;
  if (e.httpStepCount !== undefined && httpSteps.length !== e.httpStepCount) {
    failures.push(`http.request steps ${httpSteps.length} != ${e.httpStepCount}`);
  }
  const routingHeaders = lastHttpStep
    ? Object.keys(lastHttpStep.headers || {}).filter((k) => k.startsWith('x-modelselect-'))
    : [];
  if (e.httpStepNoRoutingHeaders && routingHeaders.length) {
    failures.push(`http.request step should not stamp routing headers, got ${JSON.stringify(routingHeaders)}`);
  }
  if (e.httpStepHasRoutingHeaders && !routingHeaders.length) {
    failures.push('http.request step should stamp routing headers, got none');
  }
  if (e.responseStatus !== undefined && lastHttpStep?.responseStatus !== e.responseStatus) {
    failures.push(`hook response status ${JSON.stringify(lastHttpStep?.responseStatus)} != ${e.responseStatus}`);
  }
  if (e.responseBody !== undefined && lastHttpStep?.responseBody !== e.responseBody) {
    failures.push(`hook response body ${JSON.stringify(lastHttpStep?.responseBody)} != ${JSON.stringify(e.responseBody)}`);
  }
  if (e.requestBodyModel !== undefined && lastHttpStep?.requestBodyModel !== e.requestBodyModel) {
    failures.push(`http.request body model ${JSON.stringify(lastHttpStep?.requestBodyModel)} != ${JSON.stringify(e.requestBodyModel)}`);
  }
  if (e.requestBodyPreviousResponseId !== undefined && lastHttpStep?.requestBodyPreviousResponseId !== e.requestBodyPreviousResponseId) {
    failures.push(
      `http.request previous_response_id ${JSON.stringify(lastHttpStep?.requestBodyPreviousResponseId)} != ${JSON.stringify(e.requestBodyPreviousResponseId)}`,
    );
  }
  if (e.httpStepFetchCount !== undefined && lastHttpStep?.fetchCount !== e.httpStepFetchCount) {
    failures.push(`http.request fetch count ${JSON.stringify(lastHttpStep?.fetchCount)} != ${e.httpStepFetchCount}`);
  }
  if (e.statusUpdatedAtStable) {
    const values = httpSteps.map((s) => s.statusUpdatedAt);
    if (values.some((v) => v !== values[0])) {
      failures.push(`status updatedAt changed across http.request steps: ${JSON.stringify(values)}`);
    }
  }
  if (e.statusSourceNotContains && String(lastHttpStep?.statusSource || '').includes(e.statusSourceNotContains)) {
    failures.push(`status source ${JSON.stringify(lastHttpStep?.statusSource)} should not contain ${JSON.stringify(e.statusSourceNotContains)}`);
  }
  if (e.statusModel !== undefined && lastHttpStep?.statusModel !== e.statusModel) {
    failures.push(`status model ${JSON.stringify(lastHttpStep?.statusModel)} != ${JSON.stringify(e.statusModel)}`);
  }
  if (e.switchedCount !== undefined && (seen.switches || []).length !== e.switchedCount) {
    failures.push(`switchModel called ${(seen.switches || []).length} times, expected ${e.switchedCount}`);
  }
  if (e.switchTarget !== undefined) {
    const last = (seen.switches || []).at(-1);
    if (!last || JSON.stringify(last.model) !== JSON.stringify(e.switchTarget)) {
      failures.push(`last switch model ${JSON.stringify(last?.model)} != ${JSON.stringify(e.switchTarget)}`);
    }
  }
  if (e.syntheticContains && !JSON.stringify(seen.synthetics || []).includes(e.syntheticContains)) {
    failures.push(`no synthetic output contains ${JSON.stringify(e.syntheticContains)}`);
  }
  if (e.syntheticNotContains && JSON.stringify(seen.synthetics || []).includes(e.syntheticNotContains)) {
    failures.push(`synthetic output contains ${JSON.stringify(e.syntheticNotContains)}`);
  }
  if (e.addedIncludes && !(seen.added || []).includes(e.addedIncludes)) {
    failures.push(`provider registration missing ${e.addedIncludes} (added: ${JSON.stringify(seen.added)})`);
  }
  if (e.catalogHas && !(seen.catalog || []).includes(e.catalogHas)) {
    failures.push(`catalog missing provider ${e.catalogHas}`);
  }
  if (e.virtualCount !== undefined && (seen.virtualModels || []).length !== e.virtualCount) {
    failures.push(`virtual models ${(seen.virtualModels || []).length} != ${e.virtualCount}`);
  }
  if (e.virtualModelsInclude && !(seen.virtualModels || []).includes(e.virtualModelsInclude)) {
    failures.push(`virtual models missing ${e.virtualModelsInclude}: ${JSON.stringify(seen.virtualModels || [])}`);
  }
  if (e.virtualModelsHaveLimit) {
    const limits = seen.virtualModelLimits || {};
    for (const id of seen.virtualModels || []) {
      const limit = limits[id];
      if (!limit || typeof limit.context !== 'number' || typeof limit.output !== 'number') {
        failures.push(`virtual model ${id} missing the host-required limit: ${JSON.stringify(limit)}`);
      }
    }
  }
  if (e.promptsMin !== undefined && (seen.promptsOut || []).length < e.promptsMin) {
    failures.push(`prompt hooks fired ${(seen.promptsOut || []).length} < ${e.promptsMin}`);
  }
  const retried = (seen.decisions || []).some((d) => d && d.retry === true);
  if (e.decisionRetry !== undefined && retried !== e.decisionRetry) {
    failures.push(`retry decision ${retried} != ${e.decisionRetry} (decisions: ${JSON.stringify(seen.decisions)})`);
  }
  if (e.decisionRetryCount !== undefined) {
    const n = (seen.decisions || []).filter((d) => d && d.retry === true).length;
    if (n !== e.decisionRetryCount) {
      failures.push(`retry decisions ${n} != ${e.decisionRetryCount} (decisions: ${JSON.stringify(seen.decisions)})`);
    }
  }
  if (e.proxyStatus !== undefined && seen.proxyStatus !== e.proxyStatus) {
    failures.push(`proxy status ${seen.proxyStatus} != ${e.proxyStatus}`);
  }
  if (e.proxyFetchContains && !String(seen.proxyFetchUrl || '').includes(e.proxyFetchContains)) {
    failures.push(`proxy upstream ${JSON.stringify(seen.proxyFetchUrl)} missing ${JSON.stringify(e.proxyFetchContains)}`);
  }
  if (e.proxyFetchHeaderContains) {
    const headers = seen.proxyFetchHeaders || {};
    for (const [name, expected] of Object.entries(e.proxyFetchHeaderContains)) {
      const got = headers[String(name).toLowerCase()];
      if (typeof got !== 'string' || !got.includes(expected)) {
        failures.push(`proxy upstream header ${name} ${JSON.stringify(got)} missing ${JSON.stringify(expected)}`);
      }
    }
  }
  if (e.proxyWireModel !== undefined && seen.proxyWireModel !== e.proxyWireModel) {
    failures.push(`proxy wire model ${JSON.stringify(seen.proxyWireModel)} != ${JSON.stringify(e.proxyWireModel)}`);
  }
  if (e.proxyFetchCount !== undefined && (seen.proxyFetchUrls || []).length !== e.proxyFetchCount) {
    failures.push(`proxy upstream calls ${(seen.proxyFetchUrls || []).length} != ${e.proxyFetchCount}`);
  }
  if (e.proxyWirePrefixTexts !== undefined && JSON.stringify(seen.proxyWirePrefixTexts) !== JSON.stringify(e.proxyWirePrefixTexts)) {
    failures.push(
      `proxy wire prefix texts ${JSON.stringify(seen.proxyWirePrefixTexts)} != ${JSON.stringify(e.proxyWirePrefixTexts)}`,
    );
  }
  if (e.proxyWireModels !== undefined && JSON.stringify(seen.proxyWireModels) !== JSON.stringify(e.proxyWireModels)) {
    failures.push(
      `proxy wire models ${JSON.stringify(seen.proxyWireModels)} != ${JSON.stringify(e.proxyWireModels)}`,
    );
  }
  if (e.proxyWireModelsAll !== undefined && JSON.stringify(seen.proxyWireModelsAll) !== JSON.stringify(e.proxyWireModelsAll)) {
    failures.push(
      `all proxy wire models ${JSON.stringify(seen.proxyWireModelsAll)} != ${JSON.stringify(e.proxyWireModelsAll)}`,
    );
  }
  if (e.proxyResponseContains && !String(seen.proxyResponse || '').includes(e.proxyResponseContains)) {
    failures.push(`proxy response ${JSON.stringify(String(seen.proxyResponse || '').slice(0, 200))} missing ${JSON.stringify(e.proxyResponseContains)}`);
  }
  if (e.catalogMissRef && !String(seen.catalogMiss || '').includes(e.catalogMissRef)) {
    failures.push(`catalog-miss.json missing ${e.catalogMissRef}`);
  }
  if (e.freeQuotaContains && !String(seen.freeQuota || '').includes(e.freeQuotaContains)) {
    failures.push(`free-quota.json ${JSON.stringify(String(seen.freeQuota || '').slice(0, 200))} missing ${JSON.stringify(e.freeQuotaContains)}`);
  }
  if (e.freeQuotaNotContains && String(seen.freeQuota || '').includes(e.freeQuotaNotContains)) {
    failures.push(`free-quota.json should not contain ${JSON.stringify(e.freeQuotaNotContains)}`);
  }
  if (e.runtimeInventoryContains && !String(seen.runtimeInventory || '').includes(e.runtimeInventoryContains)) {
    failures.push(`runtime-inventory.json missing ${JSON.stringify(e.runtimeInventoryContains)}`);
  }
  if (e.runtimeInventoryNotContains && String(seen.runtimeInventory || '').includes(e.runtimeInventoryNotContains)) {
    failures.push(`runtime-inventory.json should not contain ${JSON.stringify(e.runtimeInventoryNotContains)}`);
  }
  for (const want of [].concat(e.exclusionLogContains || [])) {
    if (!String(seen.exclusionLog || '').includes(want)) {
      failures.push(`exclusion-log.json ${JSON.stringify(String(seen.exclusionLog || '').slice(0, 200))} missing ${JSON.stringify(want)}`);
    }
  }
  if (e.exclusionLogNotContains && String(seen.exclusionLog || '').includes(e.exclusionLogNotContains)) {
    failures.push(`exclusion-log.json should not contain ${JSON.stringify(e.exclusionLogNotContains)}`);
  }
  if (e.usageFetchCount !== undefined && (seen.usageFetches || []).length !== e.usageFetchCount) {
    failures.push(`usage fetches ${(seen.usageFetches || []).length} != ${e.usageFetchCount} (urls: ${JSON.stringify(seen.usageFetches || [])})`);
  }
  if (e.usageLimitsContains && !String(seen.usageLimits || '').includes(e.usageLimitsContains)) {
    failures.push(`usage-limits.json ${JSON.stringify(String(seen.usageLimits || '').slice(0, 200))} missing ${JSON.stringify(e.usageLimitsContains)}`);
  }
  if (e.usageLimitsNotContains && String(seen.usageLimits || '').includes(e.usageLimitsNotContains)) {
    failures.push(`usage-limits.json should not contain ${JSON.stringify(e.usageLimitsNotContains)}`);
  }
  if (e.statusSourceContains && !String(seen.statusSources || '').includes(e.statusSourceContains)) {
    failures.push(`status source missing ${JSON.stringify(e.statusSourceContains)}: ${JSON.stringify(seen.statusSources)}`);
  }
  if (e.statusRefusalSourceContains && !String(seen.statusRefusalSources || '').includes(e.statusRefusalSourceContains)) {
    failures.push(`status refusalSource missing ${JSON.stringify(e.statusRefusalSourceContains)}: ${JSON.stringify(seen.statusRefusalSources)}`);
  }
  for (const want of [].concat(e.statusLimitsContains || [])) {
    if (!String(seen.statusLimits || '').includes(want)) {
      failures.push(`status limits missing ${JSON.stringify(want)}: ${JSON.stringify(seen.statusLimits)}`);
    }
  }
  if (e.statusLimitsNotContains && String(seen.statusLimits || '').includes(e.statusLimitsNotContains)) {
    failures.push(`status limits should not contain ${JSON.stringify(e.statusLimitsNotContains)}: ${JSON.stringify(seen.statusLimits)}`);
  }
  if (e.virtualApiProbes !== undefined
    && JSON.stringify(seen.virtualApiProbes || {}) !== JSON.stringify(e.virtualApiProbes)) {
    failures.push(
      `virtual api probes ${JSON.stringify(seen.virtualApiProbes || {})} != ${JSON.stringify(e.virtualApiProbes)}`,
    );
  }
  return failures;
}

module.exports = { run, verify };
