import { createHash } from 'node:crypto';

export const SCENARIO_MANIFEST_VERSION = 1;

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const next = value[key];
      if (next !== undefined) sorted[key] = canonicalize(next);
    }
    return sorted;
  }
  return value;
}

function sha256Hex(payload) {
  return createHash('sha256').update(JSON.stringify(canonicalize(payload))).digest('hex');
}

export function buildScenarioManifest(
  scenario,
  {
    scenarioVersion = 1,
    protocol = 'http',
    httpVersion = '1.1',
    connectionPolicy = 'keep-alive',
    sloPolicy = null,
    runtimeCompatibility = ['node', 'bun', 'deno', 'workerd'],
  } = {}
) {
  if (!scenario || typeof scenario.id !== 'string' || !scenario.id) {
    throw new TypeError('buildScenarioManifest requires a scenario with an id');
  }
  const headers = scenario.headers && typeof scenario.headers === 'object' ? canonicalize(scenario.headers) : {};
  const payload = {
    manifestVersion: SCENARIO_MANIFEST_VERSION,
    scenarioId: scenario.id,
    scenarioVersion: scenario.version ?? scenarioVersion,
    protocol: scenario.protocol ?? protocol,
    httpVersion: scenario.httpVersion ?? httpVersion,
    method: String(scenario.method || 'GET').toUpperCase(),
    route: scenario.path ?? scenario.route ?? '/',
    headers,
    body: scenario.body ?? null,
    expectedStatus: scenario.expectedStatus ?? 200,
    expectedBodyShape: scenario.expectedBodyShape ?? scenario.expectedContentType ?? null,
    connectionPolicy: scenario.connectionPolicy ?? connectionPolicy,
    sloPolicy: scenario.sloPolicy ?? sloPolicy,
    runtimeCompatibility: [...(scenario.runtimeCompatibility ?? runtimeCompatibility)].sort(),
  };

  return Object.freeze({
    ...payload,
    manifestHash: sha256Hex(payload),
  });
}

export function buildSuiteManifest(scenarios, opts = {}) {
  const manifests = [...scenarios]
    .map((scenario) => buildScenarioManifest(scenario, opts))
    .sort((a, b) => a.scenarioId.localeCompare(b.scenarioId));
  return Object.freeze({
    manifestVersion: SCENARIO_MANIFEST_VERSION,
    scenarios: manifests,
    suiteHash: sha256Hex(manifests.map((m) => ({ id: m.scenarioId, hash: m.manifestHash }))),
  });
}
