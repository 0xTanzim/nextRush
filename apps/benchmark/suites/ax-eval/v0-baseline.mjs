#!/usr/bin/env node

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');
const ERROR_BRAND = Symbol.for('nextrush.error.v1');

function estimateTokens(text) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.ceil(words * 1.3);
}

function readContextMetrics(relPath) {
  const full = path.join(REPO_ROOT, relPath);
  if (!existsSync(full)) {
    return { path: relPath, exists: false, bytes: 0, estimatedTokens: 0 };
  }
  const content = readFileSync(full, 'utf8');
  return {
    path: relPath,
    exists: true,
    bytes: Buffer.byteLength(content, 'utf8'),
    estimatedTokens: estimateTokens(content),
  };
}

function hasSubpathExport(pkgRelDir, subpath) {
  const pkgPath = path.join(REPO_ROOT, pkgRelDir, 'package.json');
  if (!existsSync(pkgPath)) return false;
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return Boolean(pkg.exports && typeof pkg.exports === 'object' && subpath in pkg.exports);
}

async function importWorkspaceDist(pkgRelDir) {
  const distUrl = pathToFileURL(path.join(REPO_ROOT, pkgRelDir, 'dist/index.js')).href;
  return await import(distUrl);
}

async function evalScenario1BuildCrudNoCli() {
  const nextrush = await importWorkspaceDist('packages/nextrush');
  const app = nextrush.createApp();
  app.use(nextrush.errorHandler({ logger: (err) => void err }));
  app.get('/users', (ctx) => ctx.json([{ id: '1', name: 'Ada' }]));
  app.get('/crash', () => {
    throw new Error('plain failure');
  });
  app.use(nextrush.notFoundHandler());

  const okRes = await app.fetch(new Request('http://localhost/users'));
  const okBody = await okRes.json();
  const notFoundRes = await app.fetch(new Request('http://localhost/missing'));
  const notFoundBody = await notFoundRes.json();
  const errRes = await app.fetch(new Request('http://localhost/crash'));
  const errBody = await errRes.json();

  const executionGatePass =
    okRes.status === 200 &&
    Array.isArray(okBody) &&
    okBody[0]?.name === 'Ada' &&
    notFoundRes.status === 404 &&
    errRes.status === 500;

  const criteria = [
    {
      id: 'C1_APP_REQUEST_CONVENIENCE',
      description: 'Application exposes app.request(path, init?) without manual Request URL boilerplate',
      pass: typeof app.request === 'function',
    },
    {
      id: 'C2_OFFLINE_PACKAGE_MANIFEST',
      description: 'nextrush ships offline version-pinned llms.txt and agent-manifest.json',
      pass:
        existsSync(path.join(REPO_ROOT, 'packages/nextrush/llms.txt')) &&
        existsSync(path.join(REPO_ROOT, 'packages/nextrush/agent-manifest.json')),
    },
    {
      id: 'C3_UNIVERSAL_ERROR_V1_ON_404_AND_PLAIN_ERROR',
      description: 'Default 404 and plain Error HTTP JSON responses include schema: "nextrush.error.v1"',
      pass:
        notFoundBody?.schema === 'nextrush.error.v1' && errBody?.schema === 'nextrush.error.v1',
    },
  ];

  await app.close();
  return {
    id: 'build-crud-no-cli',
    executionGatePass,
    criteria,
  };
}

async function evalScenario2DebugNested404() {
  const nextrush = await importWorkspaceDist('packages/nextrush');
  const app = nextrush.createApp();
  const usersRouter = nextrush.createRouter();
  usersRouter.get('/api/users', (ctx) => ctx.json({ users: [] }));
  app.route('/api', usersRouter);

  const shadowRes = await app.fetch(new Request('http://localhost/api/users'));
  const actualRes = await app.fetch(new Request('http://localhost/api/api/users'));
  const executionGatePass = shadowRes.status === 404 && actualRes.status === 200;

  let functionalCliInspectPass = false;
  const tempDir = mkdtempSync(path.join(tmpdir(), 'nr-ax-eval-v0-'));
  try {
    const entryFile = path.join(tempDir, 'app.mjs');
    const nextrushDist = pathToFileURL(path.join(REPO_ROOT, 'packages/nextrush/dist/index.js')).href;
    writeFileSync(
      entryFile,
      `import { createApp } from ${JSON.stringify(nextrushDist)};\nexport const app = createApp();\napp.get('/ping', (c) => c.json({ ok: true }));\n`
    );
    const devInspectUrl = pathToFileURL(path.join(REPO_ROOT, 'packages/dev/dist/index.js')).href;
    if (existsSync(path.join(REPO_ROOT, 'packages/dev/dist/index.js'))) {
      const devMod = await import(devInspectUrl);
      if (typeof devMod.runInspect === 'function') {
        const lines = [];
        const code = await devMod.runInspect(
          { entry: entryFile, json: true, mermaid: false, check: false, strict: false },
          (t) => lines.push(t)
        );
        functionalCliInspectPass = code === 0 && lines.length > 0;
      }
    }
  } catch {
    functionalCliInspectPass = false;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  const criteria = [
    {
      id: 'C4_ROUTER_NATIVE_AX_SUBPATH',
      description: '@nextrush/router exports ./ax standalone without CLI or nextrush meta-package',
      pass: hasSubpathExport('packages/router', './ax'),
    },
    {
      id: 'C5_CORE_AX_MODEL_AND_EXPLAIN',
      description: '@nextrush/core and nextrush export ./ax for canonical model and route explanation',
      pass:
        hasSubpathExport('packages/core', './ax') && hasSubpathExport('packages/nextrush', './ax'),
    },
    {
      id: 'C6_DEV_CLI_INSPECTS_FUNCTIONAL_APP',
      description: '@nextrush/dev inspect succeeds on functional createApp() entries without throwing',
      pass: functionalCliInspectPass,
    },
  ];

  await app.close();
  return {
    id: 'debug-nested-404',
    executionGatePass,
    criteria,
  };
}

async function evalScenario3FixDiVisibility() {
  const di = await importWorkspaceDist('packages/di');
  const cls = await importWorkspaceDist('packages/class');
  const nextrush = await importWorkspaceDist('packages/nextrush');

  class SecretService {}
  const visErr = new di.ModuleVisibilityError(
    'OrdersModule',
    'OrdersController',
    'AuthModule',
    SecretService,
    'not-exported'
  );

  class ReqDep {}
  cls.Service({ scope: 'request' })(ReqDep);

  class BubbledSingleton {
    static inject = [ReqDep];
  }
  cls.Service()(BubbledSingleton);

  class HealthController {
    static inject = [BubbledSingleton];
    ping() {
      return { ok: true };
    }
  }
  cls.Controller('/health')(HealthController);
  cls.Get('/')(HealthController.prototype, 'ping', Object.getOwnPropertyDescriptor(HealthController.prototype, 'ping'));

  const app = nextrush.createApp();
  const reg = cls.registerControllers(app, [HealthController], {
    providers: [ReqDep, BubbledSingleton],
  });
  const inspection = reg.inspect();
  const bubbledCheck = inspection.checks.find((c) => c.id === 'NR_CHECK_SCOPE_BUBBLED');

  const executionGatePass =
    visErr instanceof di.DIError &&
    visErr.code === 'DI_MODULE_VISIBILITY' &&
    Boolean(bubbledCheck);

  const errJson = typeof visErr.toJSON === 'function' ? visErr.toJSON() : undefined;
  const criteria = [
    {
      id: 'C7_BRANDED_DI_ERROR_ENVELOPE',
      description: 'DIError carries NEXTRUSH_ERROR_BRAND and toJSON() returning schema: "nextrush.error.v1"',
      pass: visErr[ERROR_BRAND] === true && errJson?.schema === 'nextrush.error.v1',
    },
    {
      id: 'C8_DI_NATIVE_AX_SUBPATH',
      description: '@nextrush/di exports ./ax standalone without @nextrush/class or CLI',
      pass: hasSubpathExport('packages/di', './ax'),
    },
    {
      id: 'C9_UNIFIED_DOCTOR_CHECK_SCHEMA',
      description: '@nextrush/class inspect().checks includes canonical DoctorCheck code and retryable fields',
      pass:
        typeof bubbledCheck?.code === 'string' && typeof bubbledCheck?.retryable === 'boolean',
    },
  ];

  await reg.shutdown();
  await app.close();
  return {
    id: 'fix-di-visibility',
    executionGatePass,
    criteria,
  };
}

async function main() {
  const writeSnapshot = process.argv.includes('--write-baseline');
  const scenarios = [
    await evalScenario1BuildCrudNoCli(),
    await evalScenario2DebugNested404(),
    await evalScenario3FixDiVisibility(),
  ];

  const allGatesPass = scenarios.every((s) => s.executionGatePass);
  const allCriteria = scenarios.flatMap((s) => s.criteria);
  const passedCriteria = allCriteria.filter((c) => c.pass).length;

  const report = {
    schema: 'nextrush.ax-eval.v0',
    profile: 'bare-wave0-baseline',
    capturedAt: new Date().toISOString(),
    nodeVersion: process.version,
    summary: {
      scenariosTotal: scenarios.length,
      executionGatesPassed: scenarios.filter((s) => s.executionGatePass).length,
      criteriaTotal: allCriteria.length,
      criteriaPassed: passedCriteria,
    },
    contextFootprint: [
      readContextMetrics('AGENTS.md'),
      readContextMetrics('skills/nextrush/SKILL.md'),
      readContextMetrics('skills/nextrush/AGENTS.md'),
      readContextMetrics('packages/nextrush/llms.txt'),
      readContextMetrics('packages/nextrush/agent-manifest.json'),
    ],
    scenarios,
  };

  if (writeSnapshot) {
    const outDir = path.join(HERE, 'baselines');
    mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'v0-bare.json');
    writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n');
  }

  console.log(JSON.stringify(report, null, 2));
  if (!allGatesPass) {
    process.exitCode = 1;
  }
}

await main();
