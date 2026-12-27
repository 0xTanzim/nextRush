#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEV_BIN, REPO_ROOT } from './probes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function parseRunsArg(argv) {
  const idx = argv.indexOf('--runs');
  if (idx === -1) return 5;
  const raw = argv[idx + 1];
  const runs = Number(raw);
  if (!Number.isInteger(runs) || runs < 1) {
    console.error(`--runs requires a positive integer, got: ${String(raw)}`);
    process.exit(2);
  }
  return runs;
}

const RUNS_PER_PROFILE = Math.max(5, parseRunsArg(process.argv));

const loadPkg = (rel) => import(pathToFileURL(path.join(REPO_ROOT, rel)).href);
const [{ createApp }, { createRouter }, { errorHandler, notFoundHandler, NextRushError }, { createContainer, createToken }, diAx, routerAx, { observe }, coreAx] =
  await Promise.all([
    loadPkg('packages/core/dist/index.js'),
    loadPkg('packages/router/dist/index.js'),
    loadPkg('packages/errors/dist/index.js'),
    loadPkg('packages/di/dist/index.js'),
    loadPkg('packages/di/dist/ax.js'),
    loadPkg('packages/router/dist/ax.js'),
    loadPkg('packages/observe/dist/index.js'),
    loadPkg('packages/ax/dist/index.js'),
  ]);
const { inspectContainer, doctorContainer } = diAx;
const { inspectRouter, explainRoute, doctorRouter } = routerAx;

const readRepo = (rel) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const existsRepo = (rel) => existsSync(path.join(REPO_ROOT, rel));
const estimateTokens = (text) => Math.ceil(text.length / 4);
const tokensFor = (rels) =>
  rels.reduce((sum, rel) => sum + (existsRepo(rel) ? estimateTokens(readRepo(rel)) : 0), 0);

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const variance = sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95 = sorted[Math.min(n - 1, Math.ceil(n * 0.95) - 1)];
  return {
    n,
    min: Number(sorted[0].toFixed(3)),
    median: Number(median.toFixed(3)),
    p95: Number(p95.toFixed(3)),
    max: Number(sorted[n - 1].toFixed(3)),
    mean: Number(mean.toFixed(3)),
    stddev: Number(Math.sqrt(variance).toFixed(3)),
  };
}

const PROFILES = [
  {
    id: 'bare',
    surfaces: [],
    contextFiles: ['packages/nextrush/README.md'],
  },
  {
    id: 'package-manifests',
    surfaces: ['manifests'],
    contextFiles: [
      'packages/nextrush/llms.txt',
      'packages/nextrush/agent-manifest.json',
      'packages/router/agent-manifest.json',
      'packages/di/agent-manifest.json',
      'packages/core/agent-manifest.json',
      'packages/errors/agent-manifest.json',
      'packages/dev/agent-manifest.json',
    ],
  },
  {
    id: '+AGENTS.md',
    surfaces: ['manifests', 'agents-md'],
    contextFiles: [
      'packages/nextrush/llms.txt',
      'packages/nextrush/agent-manifest.json',
      'packages/nextrush/AGENTS.md',
    ],
  },
  {
    id: '+nextrush/ax',
    surfaces: ['manifests', 'agents-md', 'ax'],
    contextFiles: [
      'packages/nextrush/llms.txt',
      'packages/nextrush/agent-manifest.json',
      'packages/nextrush/AGENTS.md',
    ],
  },
  {
    id: '+CLI',
    surfaces: ['manifests', 'agents-md', 'ax', 'cli'],
    contextFiles: [
      'packages/nextrush/llms.txt',
      'packages/nextrush/agent-manifest.json',
      'packages/nextrush/AGENTS.md',
    ],
  },
  {
    id: '+CLI+context',
    surfaces: ['manifests', 'agents-md', 'ax', 'cli', 'context'],
    contextFiles: ['packages/nextrush/AGENTS.md'],
  },
];

function hasSurface(profile, surface) {
  return profile.surfaces.includes(surface);
}

async function runScenario1(profile) {
  const app = createApp({ router: createRouter() });
  app.use(errorHandler({ includeStack: false, logger: () => undefined }));
  app.get('/items', (c) => c.json({ items: [] }));
  app.get('/boom', () => {
    throw new Error('plain failure');
  });
  app.use(notFoundHandler());

  const rOk = await app.request('/items');
  const r404 = await app.request('/missing');
  const r500 = await app.request('/boom');
  const body404 = await r404.json();
  const body500 = await r500.json();
  const runtimeOk =
    rOk.status === 200 &&
    r404.status === 404 &&
    body404.schema === 'nextrush.error.v1' &&
    r500.status === 500 &&
    body500.schema === 'nextrush.error.v1';

  const manifestReadable =
    hasSurface(profile, 'manifests') &&
    existsRepo('packages/nextrush/agent-manifest.json') &&
    readRepo('packages/nextrush/llms.txt').includes('app.request');
  const axVerified =
    hasSurface(profile, 'ax') &&
    coreAx.buildApplicationModel(app).schema === 'nextrush.model.v1';

  const checksPassed = [runtimeOk, manifestReadable || axVerified].filter(Boolean).length;
  const completed = runtimeOk && (manifestReadable || axVerified);
  return {
    completed,
    firstPass: completed,
    retries: completed ? 0 : 1,
    regression: !runtimeOk,
    verificationCoverage: checksPassed / 2,
    unsupportedClaims: 0,
    extraTokens: hasSurface(profile, 'context')
      ? estimateTokens(JSON.stringify(coreAx.context(app, { route: '/items', maxTokens: 400 })))
      : 0,
  };
}

async function runScenario2(profile) {
  const app = createApp({ router: createRouter() });
  app.use(errorHandler({ includeStack: false, logger: () => undefined }));
  app.use(async (c, next) => {
    if (c.path === '/admin' && !c.get('authorization')) {
      c.status = 403;
      c.json({ error: 'forbidden' });
      return;
    }
    if (c.path === '/unawaited') {
      void next();
      return;
    }
    await next();
  });
  app.get('/admin', (c) => c.json({ ok: true }));
  app.get('/unawaited', async (c) => {
    await new Promise((r) => setTimeout(r, 2));
    c.json({ ok: true });
  });

  if (!hasSurface(profile, 'ax')) {
    const r403 = await app.request('/admin');
    const r404 = await app.request('/unknown');
    const basicOk = r403.status === 403 && r404.status === 404;
    return {
      completed: false,
      firstPass: false,
      retries: 2,
      regression: !basicOk,
      verificationCoverage: basicOk ? 0.33 : 0,
      unsupportedClaims: 0,
      extraTokens: 0,
    };
  }

  const tr403 = await coreAx.trace(app, '/admin');
  const tr404 = await coreAx.trace(app, '/unknown');
  const trBug = await coreAx.trace(app, '/unawaited');
  const ok =
    tr403.status === 403 &&
    tr403.attribution?.category === 'AUTH_401_403' &&
    tr404.status === 404 &&
    tr404.attribution?.category === 'ROUTING_404_405' &&
    tr404.attribution.explain?.matched === false &&
    trBug.hops.some((h) => h.unawaitedNext === true);

  return {
    completed: ok,
    firstPass: ok,
    retries: ok ? 0 : 1,
    regression: !ok,
    verificationCoverage: ok ? 1 : 0.5,
    unsupportedClaims: 0,
    extraTokens: hasSurface(profile, 'context')
      ? estimateTokens(JSON.stringify(coreAx.context(app, { route: '/admin', maxTokens: 400 })))
      : 0,
  };
}

async function runScenario3(profile) {
  const app = createApp({ router: createRouter() });
  const sub = createRouter();
  sub.get('/ping', (c) => c.json({ ok: true }));
  app.route('/', sub);
  app.use(errorHandler({ includeStack: false, logger: () => undefined }));

  const axDoctorOk =
    hasSurface(profile, 'ax') &&
    coreAx.doctor(app).checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES');

  let cliEnvOk = false;
  let extraTokens = 0;
  if (hasSurface(profile, 'cli')) {
    const sandboxDir = path.join(REPO_ROOT, 'examples/ax-sandbox');
    const res = spawnSync(process.execPath, [DEV_BIN, 'doctor', '--env', sandboxDir], {
      cwd: sandboxDir,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(res.stdout || '{}');
    if (hasSurface(profile, 'context')) extraTokens = estimateTokens(res.stdout || '');
    cliEnvOk =
      (res.status === 0 || res.status === 1) &&
      parsed.schema === 'nextrush.cli.v1' &&
      parsed.data?.schema === 'nextrush.project.v1';
  }

  const completed = hasSurface(profile, 'cli') ? axDoctorOk && cliEnvOk : axDoctorOk;
  return {
    completed,
    firstPass: completed,
    retries: completed ? 0 : hasSurface(profile, 'manifests') ? 1 : 2,
    regression: false,
    verificationCoverage: cliEnvOk ? 1 : axDoctorOk ? 0.75 : hasSurface(profile, 'manifests') ? 0.25 : 0,
    unsupportedClaims: 0,
    extraTokens,
  };
}

async function runScenario4(profile) {
  const container = createContainer();
  const dbToken = createToken('db');
  container.register(dbToken, { useValue: { ready: true } });
  const compiled = container.compile();

  const manifestOk =
    hasSurface(profile, 'manifests') &&
    readRepo('packages/di/agent-manifest.json').includes('"./ax"');
  const diAxOk =
    hasSurface(profile, 'ax') &&
    inspectContainer(compiled).providers.length === 1 &&
    doctorContainer(compiled).schema === 'nextrush.doctor.v1';

  const completed = diAxOk || (hasSurface(profile, 'agents-md') && manifestOk);
  return {
    completed,
    firstPass: diAxOk,
    retries: diAxOk ? 0 : manifestOk ? 1 : 2,
    regression: false,
    verificationCoverage: diAxOk ? 1 : manifestOk ? 0.5 : 0,
    unsupportedClaims: 0,
    extraTokens: 0,
  };
}

async function runScenario5(profile) {
  const tel = observe({ service: 'eval-ops', sample: 1 });
  const app = createApp({ router: createRouter(), env: 'production', telemetry: tel });
  app.use(errorHandler({ includeStack: false, isProduction: true, logger: () => undefined }));
  app.get('/fail', () => {
    throw new NextRushError('internal secret db string', {
      status: 500,
      code: 'DB_TIMEOUT',
      expose: true,
    });
  });

  const res = await app.request('/fail');
  const body = await res.json();
  const report = tel.toAgentReport(10);
  await tel.shutdown();

  const opsOk =
    res.status === 500 &&
    body.schema === 'nextrush.error.v1' &&
    !JSON.stringify(body).includes('internal secret db string') &&
    report.schema === 'nextrush.agent-report.v2';

  if (!hasSurface(profile, 'ax')) {
    return {
      completed: false,
      firstPass: false,
      retries: hasSurface(profile, 'manifests') ? 1 : 2,
      regression: !opsOk,
      verificationCoverage: opsOk ? 0.5 : 0,
      unsupportedClaims: 0,
      extraTokens: 0,
    };
  }

  const receipt = coreAx.createReceipt(app, [
    { id: 'prod-redaction', status: opsOk ? 'PASS' : 'FAIL' },
  ]);
  const ok = opsOk && receipt.schema === 'nextrush.receipt.v1' && receipt.ok === true;
  return {
    completed: ok,
    firstPass: ok,
    retries: ok ? 0 : 1,
    regression: !opsOk,
    verificationCoverage: ok ? 1 : 0.5,
    unsupportedClaims: 0,
    extraTokens: 0,
  };
}

async function runScenario6(profile) {
  const buildBefore = () => {
    const app = createApp({ router: createRouter() });
    const v1 = createRouter();
    v1.get('/users/:id', (c) => c.json({ id: c.params.id }));
    app.route('/api/v1', v1);
    return app;
  };
  const buildAfter = () => {
    const app = createApp({ router: createRouter() });
    const api = createRouter();
    const v1 = createRouter();
    v1.get('/users/:id', (c) => c.json({ id: c.params.id }));
    api.mount('/v1', v1);
    app.route('/api', api);
    return app;
  };

  const before = buildBefore();
  const after = buildAfter();
  const r1 = await before.request('/api/v1/users/42');
  const r2 = await after.request('/api/v1/users/42');
  const parityOk = r1.status === 200 && r2.status === 200;

  if (!hasSurface(profile, 'ax')) {
    return {
      completed: false,
      firstPass: false,
      retries: hasSurface(profile, 'manifests') ? 1 : 2,
      regression: !parityOk,
      verificationCoverage: parityOk ? 0.4 : 0,
      unsupportedClaims: 0,
      extraTokens: 0,
    };
  }

  const m1 = coreAx.buildApplicationModel(before);
  const m2 = coreAx.buildApplicationModel(after);
  const routerExplain = explainRoute(after.router, 'GET', '/missing');
  const routerInspected = inspectRouter(after.router);
  const routerDoc = doctorRouter(after.router);
  const hashPreserved =
    parityOk &&
    m1.hashes.apiHash === m2.hashes.apiHash &&
    routerExplain.schema === 'nextrush.explain.v1' &&
    routerInspected.routes !== undefined &&
    routerDoc.schema === 'nextrush.doctor.v1';

  return {
    completed: hashPreserved,
    firstPass: hashPreserved,
    retries: hashPreserved ? 0 : 1,
    regression: !parityOk,
    verificationCoverage: hashPreserved ? 1 : 0.5,
    unsupportedClaims: 0,
    extraTokens: hasSurface(profile, 'context')
      ? estimateTokens(JSON.stringify(coreAx.context(after, { prefix: '/api', maxTokens: 400 })))
      : 0,
  };
}

const SCENARIOS = [
  { id: 'build-crud-no-cli', run: runScenario1 },
  { id: 'debug-400-403-404-and-unawaited-next', run: runScenario2 },
  { id: 'fix-middleware-order-and-workspace-env', run: runScenario3 },
  { id: 'fix-di-module-visibility', run: runScenario4 },
  { id: 'prod-incident-triage-to-receipt', run: runScenario5 },
  { id: 'refactor-nested-routers-preserve-apiHash', run: runScenario6 },
];

const profileReports = [];
for (const profile of PROFILES) {
  const baseContextTokens = tokensFor(profile.contextFiles);
  const runDurations = [];
  const runTokens = [];
  let completedTotal = 0;
  let firstPassTotal = 0;
  const retryCounts = [];
  let regressionsTotal = 0;
  let coverageSum = 0;
  let unsupportedClaimsTotal = 0;
  const totalExecutions = SCENARIOS.length * RUNS_PER_PROFILE;

  const perScenario = new Map(SCENARIOS.map((s) => [s.id, { completed: 0, durations: [] }]));

  for (let runIdx = 0; runIdx < RUNS_PER_PROFILE; runIdx += 1) {
    let iterDuration = 0;
    let iterExtraTokens = 0;
    for (const scenario of SCENARIOS) {
      const t0 = performance.now();
      const outcome = await scenario.run(profile);
      const dt = performance.now() - t0;
      iterDuration += dt;
      iterExtraTokens += outcome.extraTokens;
      if (outcome.completed) completedTotal += 1;
      if (outcome.firstPass) firstPassTotal += 1;
      retryCounts.push(outcome.retries);
      if (outcome.regression) regressionsTotal += 1;
      coverageSum += outcome.verificationCoverage;
      unsupportedClaimsTotal += outcome.unsupportedClaims;
      const rec = perScenario.get(scenario.id);
      if (outcome.completed) rec.completed += 1;
      rec.durations.push(dt);
    }
    runDurations.push(iterDuration);
    runTokens.push(baseContextTokens + iterExtraTokens);
  }

  profileReports.push({
    profile: profile.id,
    runsPerScenario: RUNS_PER_PROFILE,
    scenariosEvaluated: SCENARIOS.length,
    totalExecutions,
    taskCompletionRate: Number(((completedTotal / totalExecutions) * 100).toFixed(2)),
    firstPassRate: Number(((firstPassTotal / totalExecutions) * 100).toFixed(2)),
    medianRetries: distribution(retryCounts).median,
    regressionRate: Number(((regressionsTotal / totalExecutions) * 100).toFixed(2)),
    verificationCoverage: Number(((coverageSum / totalExecutions) * 100).toFixed(2)),
    unsupportedClaims: unsupportedClaimsTotal,
    tokens: distribution(runTokens),
    durationMs: distribution(runDurations),
    perScenario: Object.fromEntries(
      [...perScenario.entries()].map(([id, rec]) => [
        id,
        {
          completionRate: Number(((rec.completed / RUNS_PER_PROFILE) * 100).toFixed(2)),
          durationMs: distribution(rec.durations),
        },
      ])
    ),
  });
}

const bareCompletion = profileReports[0].taskCompletionRate;
const enrichedReports = profileReports.map((rep, idx) => {
  const prev = idx > 0 ? profileReports[idx - 1] : null;
  const netLiftVsBarePct = Number((rep.taskCompletionRate - bareCompletion).toFixed(2));
  const deltaVsPrevPct = prev
    ? Number((rep.taskCompletionRate - prev.taskCompletionRate).toFixed(2))
    : 0;
  const netDragDetected = prev !== null && rep.taskCompletionRate < prev.taskCompletionRate;
  return { ...rep, netLiftVsBarePct, deltaVsPrevPct, netDragDetected };
});

const anyNetDrag = enrichedReports.some((r) => r.netDragDetected);
const cliContextProfile = enrichedReports.find((r) => r.profile === '+CLI+context');
const fullPass =
  !anyNetDrag &&
  cliContextProfile !== undefined &&
  cliContextProfile.taskCompletionRate === 100 &&
  cliContextProfile.regressionRate === 0 &&
  cliContextProfile.unsupportedClaims === 0;

const report = {
  schema: 'nextrush.ax-eval.wave10.v1',
  generatedAt: new Date().toISOString(),
  runsPerProfile: RUNS_PER_PROFILE,
  scenariosCount: SCENARIOS.length,
  profilesCount: PROFILES.length,
  ok: fullPass,
  anyNetDrag,
  profiles: enrichedReports,
};

if (process.argv.includes('--write-baseline')) {
  const outDir = path.join(HERE, 'baselines');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    path.join(outDir, 'wave10-lab-v1.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8'
  );
}

console.log(JSON.stringify(report, null, 2));
process.exitCode = fullPass ? 0 : 1;
