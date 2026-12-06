const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'QUERY']);
const DIRECTIONS = new Set(['favours', 'costs', 'neutral']);

const violation = (code, subject, message, fix) => ({ code, subject, message, fix });

function isNonEmptyString(value) {
  return typeof value === 'string' && value !== '';
}

function checkFrameworks({ frameworks, runtimeOf, runtimeIds, serversDir, fileExists }) {
  const found = [];
  for (const [id, framework] of Object.entries(frameworks)) {
    for (const field of ['name', 'file', 'description']) {
      if (!isNonEmptyString(framework[field])) {
        found.push(violation('E_CATALOG_FRAMEWORK_FIELD', id, `${id}.${field} must be a non-empty string`, `Set "${field}" on the "${id}" entry in catalog/frameworks.js.`));
      }
    }
    const runtime = runtimeOf(framework);
    if (!runtimeIds.includes(runtime)) {
      found.push(violation('E_CATALOG_RUNTIME_UNKNOWN', id, `${id} uses runtime "${runtime}", which is not registered`, `Use one of: ${runtimeIds.join(', ')}, or register the runtime in src/exec/runtimes.js.`));
    }
    if (isNonEmptyString(framework.file)) {
      if (!fileExists(`${serversDir}/${framework.file}`)) {
        found.push(violation('E_CATALOG_SERVER_MISSING', id, `${id}: server file ${framework.file} does not exist`, `Create catalog/servers/${framework.file} or correct "file".`));
      }
      if (framework.file.split('/')[0] !== runtime) {
        found.push(violation('E_CATALOG_RUNTIME_DIR', id, `${id}: ${framework.file} is not under the folder named after runtime "${runtime}"`, `Move the server to catalog/servers/${runtime}/.`));
      }
    }
  }
  return found;
}

function checkBaselinesAndDefaults({ frameworks, runtimeOf, defaultSets }) {
  const found = [];
  const runtimes = new Set(Object.values(frameworks).map(runtimeOf));
  for (const runtime of runtimes) {
    const baselines = Object.entries(frameworks).filter(([, f]) => runtimeOf(f) === runtime && f.isBaseline);
    if (baselines.length !== 1) {
      found.push(violation('E_CATALOG_BASELINE', runtime, `runtime "${runtime}" needs exactly one isBaseline framework, found ${baselines.length}`, 'Flag exactly one framework per runtime with isBaseline: true; ratios are taken against it.'));
    }
  }
  for (const [label, ids] of Object.entries(defaultSets)) {
    const unknown = ids.filter((id) => !frameworks[id]);
    if (unknown.length > 0) {
      found.push(violation('E_CATALOG_DEFAULT_SET', label, `${label} names unregistered framework(s): ${unknown.join(', ')}`, 'Remove the id or register it in catalog/frameworks.js.'));
      continue;
    }
    if (new Set(ids.map((id) => runtimeOf(frameworks[id]))).size > 1) {
      found.push(violation('E_CATALOG_DEFAULT_SET', label, `${label} mixes runtimes`, 'A comparison set must hold one runtime; ratios across runtimes are meaningless.'));
    }
    if (!ids.some((id) => frameworks[id].isBaseline)) {
      found.push(violation('E_CATALOG_DEFAULT_SET', label, `${label} contains no baseline framework`, 'Add the runtime baseline to the set.'));
    }
  }
  return found;
}

function checkScenarios({ scenarios }) {
  const found = [];
  const seen = new Set();
  for (const scenario of scenarios) {
    const id = scenario.id;
    if (seen.has(id)) found.push(violation('E_CATALOG_SCENARIO', id, `duplicate scenario id "${id}"`, 'Give every scenario a unique id.'));
    seen.add(id);
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(id)) {
      found.push(violation('E_CATALOG_SCENARIO', String(id), `scenario id "${id}" is not kebab-case`, 'Use lowercase letters, digits and hyphens, starting with a letter.'));
    }
    if (!METHODS.has(scenario.method)) found.push(violation('E_CATALOG_SCENARIO', id, `${id}: unknown method ${scenario.method}`, `Use one of: ${[...METHODS].join(', ')}.`));
    if (typeof scenario.path !== 'string' || !scenario.path.startsWith('/')) found.push(violation('E_CATALOG_SCENARIO', id, `${id}: path must start with "/"`, 'Give the scenario a rooted request path.'));
    if (!Number.isInteger(scenario.expectStatus)) found.push(violation('E_CATALOG_SCENARIO', id, `${id}: expectStatus must be an integer`, 'Declare the status the servers must return.'));
    if (typeof scenario.identicalOutput !== 'boolean') found.push(violation('E_CATALOG_SCENARIO', id, `${id}: identicalOutput must be a boolean`, 'Declare whether every framework must return byte-identical output.'));
    if (scenario.body !== undefined && scenario.method === 'GET') found.push(violation('E_CATALOG_SCENARIO', id, `${id}: a GET scenario carries a body`, 'Use a method that carries a body, or drop the body.'));
    if (scenario.suites !== undefined) {
      const valid = Array.isArray(scenario.suites) && scenario.suites.every((tag) => isNonEmptyString(tag) && tag !== 'all');
      if (!valid) found.push(violation('E_CATALOG_SCENARIO_SUITE', id, `${id}: suites must be an array of suite names, and "all" is reserved`, 'Tag with names such as "core"; omit suites to run only under "all".'));
    }
    if (scenario.equalWork === false && scenario.identicalOutput !== true) {
      found.push(violation('E_CATALOG_SCENARIO', id, `${id}: equalWork:false only makes sense on a like-for-like scenario`, 'Drop equalWork, or set identicalOutput: true.'));
    }
  }
  return found;
}

function checkDeviations({ frameworks, deviations }) {
  const found = [];
  for (const [id, list] of Object.entries(deviations)) {
    if (!frameworks[id]) {
      found.push(violation('E_CATALOG_DEVIATION', id, `deviations are declared for unregistered framework "${id}"`, 'Remove the entry or register the framework.'));
      continue;
    }
    for (const deviation of list) {
      for (const field of ['setting', 'from', 'to', 'why']) {
        if (!isNonEmptyString(deviation[field])) found.push(violation('E_CATALOG_DEVIATION', id, `${id}: deviation field "${field}" must be a non-empty string`, `Fill "${field}" on the ${id} deviation "${deviation.setting ?? '?'}".`));
      }
      if (!DIRECTIONS.has(deviation.direction)) {
        found.push(violation('E_CATALOG_DEVIATION', id, `${id}: deviation direction "${deviation.direction}" is not one of ${[...DIRECTIONS].join(', ')}`, 'State whether the deviation favours or costs the framework, or is neutral.'));
      }
    }
  }
  return found;
}

function checkProfiles({ profiles }) {
  const found = [];
  for (const [name, profile] of Object.entries(profiles)) {
    if (!Array.isArray(profile.connections) || profile.connections.length === 0) found.push(violation('E_CATALOG_PROFILE', name, `${name}.connections must be a non-empty array`, 'List the concurrency levels.'));
    if (!Number.isInteger(profile.runs) || profile.runs <= 0) found.push(violation('E_CATALOG_PROFILE', name, `${name}.runs must be a positive integer`, 'Set the number of measured repetitions.'));
    if (typeof profile.duration !== 'string') found.push(violation('E_CATALOG_PROFILE', name, `${name}.duration must be a string such as "10s"`, 'Set the per-cell duration.'));
    if (typeof profile.publishable !== 'boolean') found.push(violation('E_CATALOG_PROFILE', name, `${name}.publishable must be a boolean`, 'Declare whether the profile can back a published number.'));
    if (profile.publishable === true && profile.comparison !== true) {
      found.push(violation('E_CATALOG_PROFILE', name, `${name} is publishable but not a comparison profile, so it would measure a single framework`, 'Set comparison: true, or make the profile non-publishable.'));
    }
  }
  return found;
}

function checkWorkManifest({ frameworks, workManifest, idiomaticScenarioIds }) {
  const found = [];
  for (const id of Object.keys(frameworks)) {
    const entry = workManifest[id];
    if (!entry) {
      found.push(violation('E_CATALOG_WORK_MANIFEST', id, `${id} has no work-manifest entry, so its idiomatic scenarios are undisclosed`, `Add "${id}" to catalog/work-manifest.js.`));
      continue;
    }
    for (const scenarioId of idiomaticScenarioIds) {
      if (!isNonEmptyString(entry[scenarioId])) {
        found.push(violation('E_CATALOG_WORK_MANIFEST', id, `${id}: work-manifest must describe what it does for the idiomatic scenario "${scenarioId}"`, `Add a "${scenarioId}" description to the "${id}" entry in catalog/work-manifest.js.`));
      }
    }
  }
  for (const id of Object.keys(workManifest)) {
    if (!frameworks[id]) found.push(violation('E_CATALOG_WORK_MANIFEST', id, `work-manifest names unregistered framework "${id}"`, 'Remove the entry or register the framework.'));
  }
  return found;
}

export function validateCatalog(catalog) {
  const input = { fileExists: () => true, defaultSets: {}, deviations: {}, workManifest: {}, idiomaticScenarioIds: [], ...catalog };
  return [
    ...checkFrameworks(input),
    ...checkBaselinesAndDefaults(input),
    ...checkScenarios(input),
    ...checkDeviations(input),
    ...checkProfiles(input),
    ...checkWorkManifest(input),
  ];
}
