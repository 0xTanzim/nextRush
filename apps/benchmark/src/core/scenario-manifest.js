import { createHash } from 'node:crypto';

export const SCENARIO_MANIFEST_VERSION = 1;
export const EXPERIMENT_MANIFEST_VERSION = 1;

export function deepCloneCanonical(value) {
  if (Array.isArray(value)) return value.map(deepCloneCanonical);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const next = value[key];
      if (next !== undefined) sorted[key] = deepCloneCanonical(next);
    }
    return sorted;
  }
  return value;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

export function sha256Hex(payload) {
  return createHash('sha256').update(JSON.stringify(deepCloneCanonical(payload))).digest('hex');
}

export function buildScenarioManifest(
  scenario,
  {
    scenarioVersion = 1,
    protocol = 'http',
    httpVersion = '1.1',
    connectionPolicy = 'keep-alive',
    sloPolicy = null,
    runtimeCompatibility = null,
  } = {}
) {
  if (!scenario || typeof scenario.id !== 'string' || !scenario.id) {
    throw new TypeError('buildScenarioManifest requires a scenario with an id');
  }
  const headers = scenario.headers && typeof scenario.headers === 'object' ? deepCloneCanonical(scenario.headers) : {};
  const expectedStatus = scenario.expectStatus ?? scenario.expectedStatus ?? null;
  const resolvedCompat = Array.isArray(scenario.runtimeCompatibility)
    ? [...scenario.runtimeCompatibility].sort()
    : Array.isArray(runtimeCompatibility)
      ? [...runtimeCompatibility].sort()
      : null;

  const payload = deepCloneCanonical({
    manifestVersion: SCENARIO_MANIFEST_VERSION,
    scenarioId: scenario.id,
    scenarioVersion: scenario.version ?? scenarioVersion,
    protocol: scenario.protocol ?? protocol,
    httpVersion: scenario.httpVersion ?? httpVersion,
    method: String(scenario.method || 'GET').toUpperCase(),
    route: scenario.path ?? scenario.route ?? '/',
    headers,
    body: scenario.body ?? null,
    expectedStatus,
    expectedBodyShape: scenario.expectedBodyShape ?? scenario.expectedContentType ?? null,
    identicalOutput: scenario.identicalOutput ?? null,
    connectionPolicy: scenario.connectionPolicy ?? connectionPolicy,
    sloPolicy: scenario.sloPolicy ?? sloPolicy,
    runtimeCompatibility: resolvedCompat,
  });

  return deepFreeze({
    ...payload,
    manifestHash: sha256Hex(payload),
  });
}

export function buildExperimentManifest({
  scenarioManifestHash = null,
  runtime = null,
  runtimeVersion = null,
  runtimeFlags = [],
  driver = null,
  driverVersion = null,
  warmup = null,
  duration = null,
  connections = null,
  offeredRate = null,
  seed = null,
  pairOrder = null,
  pinning = null,
  buildFingerprint = null,
  sourceHash = null,
  hostFingerprint = null,
  cgroupLimits = null,
  sloPolicy = null,
  regressionPolicy = null,
} = {}) {
  const payload = deepCloneCanonical({
    manifestVersion: EXPERIMENT_MANIFEST_VERSION,
    scenarioManifestHash,
    runtime,
    runtimeVersion,
    runtimeFlags,
    driver,
    driverVersion,
    warmup,
    duration,
    connections,
    offeredRate,
    seed,
    pairOrder,
    pinning,
    buildFingerprint,
    sourceHash,
    hostFingerprint,
    cgroupLimits,
    sloPolicy,
    regressionPolicy,
  });

  return deepFreeze({
    ...payload,
    experimentHash: sha256Hex(payload),
  });
}

export function buildSuiteManifest(scenarios, opts = {}) {
  const manifests = [...scenarios]
    .map((scenario) => buildScenarioManifest(scenario, opts))
    .sort((a, b) => a.scenarioId.localeCompare(b.scenarioId));
  return deepFreeze({
    manifestVersion: SCENARIO_MANIFEST_VERSION,
    scenarios: manifests,
    suiteHash: sha256Hex(manifests.map((m) => ({ id: m.scenarioId, hash: m.manifestHash }))),
  });
}
