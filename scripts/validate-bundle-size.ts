/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

export interface ForbiddenModuleRule {
  readonly label: string;
  readonly pathPattern: RegExp;
}

export interface BundleBudgetTarget {
  readonly id: string;
  readonly description: string;
  readonly entrySource: string;
  readonly platform: 'neutral' | 'node';
  readonly maxMinifiedBytes: number;
  readonly maxGzipBytes: number;
  readonly forbiddenModules?: readonly ForbiddenModuleRule[];
}

export interface BundleMeasurement {
  readonly id: string;
  readonly minifiedBytes: number;
  readonly gzipBytes: number;
  readonly leakedAxMarkers: readonly string[];
}

export interface IsolationInputMeta {
  readonly bytesInOutput?: number;
}

export interface ColdRuntimeResult {
  readonly runtime: string;
  readonly version: string;
  readonly medianMs: number;
  readonly minMs: number;
  readonly maxMs: number;
  readonly medianRegMs: number;
  readonly medianCompileMs: number;
  readonly medianBuildMs: number;
  readonly compiledRoutes: number;
}

export interface ColdStartMeasurement {
  readonly routeTable: readonly ColdRuntimeResult[];
  readonly appLevel: readonly ColdRuntimeResult[];
}

export const FORBIDDEN_ROOT_AX_MARKERS: readonly string[] = Object.freeze([
  'nextrush.model.v1',
  'nextrush.project.v1',
  'nextrush.explain.v1',
  'nextrush.trace.v1',
  'nextrush.batch.v1',
  'nextrush.receipt.v1',
  'nextrush.capability.v1',
  'nextrush.cli.v1',
  'nextrush.compiler-report.v1',
]);

const FORBIDDEN_RUNTIME_WEB: ForbiddenModuleRule = Object.freeze({
  label: '@nextrush/runtime/web',
  pathPattern: /^packages\/runtime\/(src|dist)\/web\.(ts|js)$/,
});
const FORBIDDEN_RUNTIME_SERVER: ForbiddenModuleRule = Object.freeze({
  label: '@nextrush/runtime/server',
  pathPattern: /^packages\/runtime\/(src|dist)\/server\.(ts|js)$/,
});
const FORBIDDEN_STREAM: ForbiddenModuleRule = Object.freeze({
  label: '@nextrush/stream',
  pathPattern: /^packages\/stream\/(src|dist)\//,
});
const FORBIDDEN_PLAN_BUILDER: ForbiddenModuleRule = Object.freeze({
  label: 'plan-builder',
  pathPattern: /packages\/core\/src\/compiler\/plan-builder\.ts$/,
});
const FORBIDDEN_TELEMETRY_ENVELOPE: ForbiddenModuleRule = Object.freeze({
  label: 'telemetry-envelope',
  pathPattern: /packages\/core\/src\/compiler\/telemetry-envelope\.ts$/,
});
const FORBIDDEN_INLINE_CONTRACT: ForbiddenModuleRule = Object.freeze({
  label: 'inline-contract',
  pathPattern: /packages\/core\/src\/compiler\/inline-contract\.ts$/,
});
const FORBIDDEN_SCHEMA: ForbiddenModuleRule = Object.freeze({
  label: '@nextrush/schema',
  pathPattern: /^packages\/schema\/(src|dist)\//,
});
const FORBIDDEN_RESTARTABLE: ForbiddenModuleRule = Object.freeze({
  label: 'restartable',
  pathPattern: /^packages\/core\/(src\/restartable\.ts|dist\/restartable\.js)$/,
});
const FORBIDDEN_ADAPTER_NODE: ForbiddenModuleRule = Object.freeze({
  label: '@nextrush/adapter-node',
  pathPattern: /^packages\/adapters\/node\/(src|dist)\//,
});
const FORBIDDEN_ROUTER_AX: ForbiddenModuleRule = Object.freeze({
  label: './ax',
  pathPattern: /^packages\/router\/(src|dist)\/ax\.(ts|js)$/,
});
const FORBIDDEN_ACCEPT_QUERY: ForbiddenModuleRule = Object.freeze({
  label: 'accept-query.ts',
  pathPattern: /^packages\/router\/(src|dist)\/accept-query\.(ts|js)$/,
});

export const COLD_N1000_MAX_MEDIAN_MS = 12;
const COLD_N1000_WARMUP_RUNS = 3;
const COLD_N1000_TIMED_RUNS = 10;
const COLD_N1000_CHILD_TIMEOUT_MS = 120_000;

export const BUNDLE_TARGETS: readonly BundleBudgetTarget[] = Object.freeze([
  {
    id: 'router-leaf',
    description: 'Standalone @nextrush/router root import (Web-neutral)',
    entrySource:
      "import { createRouter } from '@nextrush/router'; const r = createRouter(); r.get('/users/:id', (c) => c.json({ id: c.params.id })); export default r;",
    platform: 'neutral',
    maxMinifiedBytes: 67_300,
    maxGzipBytes: 22_700,
    forbiddenModules: Object.freeze([FORBIDDEN_ROUTER_AX, FORBIDDEN_ACCEPT_QUERY]),
  },
  {
    id: 'di-leaf',
    description: 'Standalone @nextrush/di root import (Web-neutral)',
    entrySource:
      "import { createContainer } from '@nextrush/di'; const c = createContainer(); export default c;",
    platform: 'neutral',
    maxMinifiedBytes: 42_900,
    maxGzipBytes: 13_600,
  },
  {
    id: 'cookies-leaf',
    description: 'Standalone @nextrush/cookies root import (decoupled from @nextrush/runtime)',
    entrySource:
      "import { cookies, signedCookies } from '@nextrush/cookies'; export default [cookies(), signedCookies({ secret: 'test-secret-0123456789' })];",
    platform: 'neutral',
    maxMinifiedBytes: 22_500,
    maxGzipBytes: 9_000,
  },
  {
    id: 'core-only',
    description: 'Minimal Web-portable { createApp } + { createRouter } app (no adapter, no runtime, no cold subsystems)',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default app;",
    platform: 'neutral',
    maxMinifiedBytes: 139_500,
    maxGzipBytes: 47_000,
    forbiddenModules: Object.freeze([
      FORBIDDEN_RUNTIME_WEB,
      FORBIDDEN_STREAM,
      FORBIDDEN_PLAN_BUILDER,
      FORBIDDEN_TELEMETRY_ENVELOPE,
      FORBIDDEN_INLINE_CONTRACT,
      FORBIDDEN_SCHEMA,
      FORBIDDEN_RESTARTABLE,
    ]),
  },
  {
    id: 'edge-core-router',
    description: 'Minimal Web-portable @nextrush/core + @nextrush/router fetch app',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { toFetchHandler } from '@nextrush/runtime/web'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default { fetch: toFetchHandler(app) };",
    platform: 'neutral',
    maxMinifiedBytes: 202_200,
    maxGzipBytes: 66_600,
  },
  {
    id: 'node-root',
    description: 'Default nextrush functional meta-package root import (Node)',
    entrySource:
      "import { createApp } from 'nextrush'; const app = createApp(); app.get('/health', (c) => c.json({ ok: true })); export default app;",
    platform: 'node',
    maxMinifiedBytes: 139_500,
    maxGzipBytes: 47_000,
    forbiddenModules: Object.freeze([
      FORBIDDEN_ADAPTER_NODE,
      FORBIDDEN_RUNTIME_WEB,
      FORBIDDEN_STREAM,
      FORBIDDEN_PLAN_BUILDER,
      FORBIDDEN_SCHEMA,
    ]),
  },
  {
    id: 'node-adapter',
    description: '@nextrush/adapter-node createHandler + @nextrush/core + @nextrush/router (Node)',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { createHandler } from '@nextrush/adapter-node'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default createHandler(app);",
    platform: 'node',
    maxMinifiedBytes: 208_200,
    maxGzipBytes: 68_400,
    forbiddenModules: Object.freeze([FORBIDDEN_RUNTIME_WEB, FORBIDDEN_STREAM]),
  },
  {
    id: 'edge-adapter',
    description: 'Web-portable @nextrush/adapter-edge + @nextrush/core + @nextrush/router fetch handler',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { createFetchHandler } from '@nextrush/adapter-edge'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default { fetch: createFetchHandler(app) };",
    platform: 'neutral',
    maxMinifiedBytes: 203_000,
    maxGzipBytes: 66_800,
    forbiddenModules: Object.freeze([FORBIDDEN_RUNTIME_SERVER, FORBIDDEN_STREAM]),
  },
  {
    id: 'class-di',
    description: '@nextrush/class controller + @nextrush/di + @nextrush/core + @nextrush/router',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { Controller, Get, registerControllers } from '@nextrush/class'; @Controller('/h') class H { @Get() ok() { return { ok: true }; } } const app = createApp({ router: createRouter() }); registerControllers(app, [H]); export default app;",
    platform: 'neutral',
    // +398 B min / +119 B gzip from M-01 compile-time TENANCY_STAGE_KEY guard-order check (RFC-064 INV-4).
    maxMinifiedBytes: 254_500,
    maxGzipBytes: 82_500,
    forbiddenModules: Object.freeze([
      FORBIDDEN_PLAN_BUILDER,
      FORBIDDEN_TELEMETRY_ENVELOPE,
      FORBIDDEN_INLINE_CONTRACT,
      FORBIDDEN_RESTARTABLE,
    ]),
  },
]);

export function findLeakedAxMarkers(bundleCode: string): string[] {
  const leaked: string[] = [];
  for (const marker of FORBIDDEN_ROOT_AX_MARKERS) {
    if (bundleCode.includes(marker)) {
      leaked.push(marker);
    }
  }
  return leaked;
}

export function evaluateBundleMeasurement(
  target: BundleBudgetTarget,
  measurement: BundleMeasurement
): string[] {
  const problems: string[] = [];
  if (measurement.leakedAxMarkers.length > 0) {
    problems.push(
      `${target.id}: leaked cold ./ax markers into root bundle: ${measurement.leakedAxMarkers.join(', ')}`
    );
  }
  if (measurement.minifiedBytes > target.maxMinifiedBytes) {
    problems.push(
      `${target.id}: minified size ${String(measurement.minifiedBytes)} B exceeds max ${String(target.maxMinifiedBytes)} B`
    );
  }
  if (measurement.gzipBytes > target.maxGzipBytes) {
    problems.push(
      `${target.id}: gzip size ${String(measurement.gzipBytes)} B exceeds max ${String(target.maxGzipBytes)} B`
    );
  }
  return problems;
}

export function findIsolationViolations(
  targetId: string,
  rules: readonly ForbiddenModuleRule[],
  inputs: Readonly<Record<string, IsolationInputMeta>>,
  repoRoot: string
): string[] {
  const problems: string[] = [];
  for (const rule of rules) {
    for (const [absolutePath, meta] of Object.entries(inputs)) {
      const relative = path.relative(repoRoot, absolutePath).split(path.sep).join('/');
      if (!rule.pathPattern.test(relative)) continue;
      const bytes = meta.bytesInOutput ?? 0;
      if (bytes > 0) {
        problems.push(
          `${targetId}: forbidden module ${rule.label} leaked into bundle via ${relative} (${String(bytes)} B in output; expected 0 B)`
        );
      }
    }
  }
  return problems;
}

export function evaluateColdBudget(
  results: readonly ColdRuntimeResult[],
  maxMedianMs: number
): string[] {
  const problems: string[] = [];
  for (const result of results) {
    if (!(result.medianMs <= maxMedianMs)) {
      problems.push(
        `cold.n1000: ${result.runtime} ${result.version} median cold route-table build ${result.medianMs.toFixed(3)} ms exceeds ${String(maxMedianMs)} ms cap (min ${result.minMs.toFixed(3)} ms, max ${result.maxMs.toFixed(3)} ms, compiled ${String(result.compiledRoutes)} routes)`
      );
    }
  }
  return problems;
}

const REQUIRED_DIST_OUTPUTS: readonly string[] = [
  'packages/types/dist/index.js',
  'packages/errors/dist/index.js',
  'packages/router/dist/index.js',
  'packages/middleware/cookies/dist/index.js',
  'packages/di/dist/index.js',
  'packages/runtime/dist/core.js',
  'packages/runtime/dist/server.js',
  'packages/runtime/dist/web.js',
  'packages/stream/dist/index.js',
  'packages/core/dist/index.js',
  'packages/adapters/node/dist/index.js',
  'packages/adapters/edge/dist/index.js',
  'packages/class/dist/index.js',
  'packages/nextrush/dist/index.js',
  'packages/nextrush/dist/node.js',
  'packages/nextrush/dist/serve.js',
  'packages/nextrush/dist/fetch.js',
];

type PackageExportTarget = string | Record<string, string | undefined>;

function pickExportTarget(target: PackageExportTarget, preferSource: boolean): string | undefined {
  if (typeof target === 'string') return target;
  if (preferSource) {
    const source = target['nextrush-source'];
    if (source !== undefined) return source;
  }
  return target.import ?? target.default;
}

function buildWorkspaceEntryMap(repoRoot: string, preferSource: boolean): Map<string, string> {
  const map = new Map<string, string>();

  function scan(dir: string, depth: number): void {
    if (depth > 2 || !existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.turbo') continue;
      const full = path.join(dir, entry);
      if (!statSync(full).isDirectory()) continue;
      const pkgJsonPath = path.join(full, 'package.json');
      if (existsSync(pkgJsonPath)) {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
          name?: string;
          main?: string;
          exports?: Record<string, PackageExportTarget>;
        };
        if (pkg.name) {
          if (pkg.exports && typeof pkg.exports === 'object') {
            for (const [subpath, target] of Object.entries(pkg.exports)) {
              const rel = pickExportTarget(target, preferSource);
              if (rel) {
                const key = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.replace(/^\.\//, '')}`;
                map.set(key, path.resolve(full, rel));
              }
            }
          } else if (pkg.main) {
            map.set(pkg.name, path.resolve(full, pkg.main));
          }
        }
      }
      scan(full, depth + 1);
    }
  }

  scan(path.join(repoRoot, 'packages'), 0);
  return map;
}

export function buildWorkspaceDistMap(repoRoot: string): Map<string, string> {
  return buildWorkspaceEntryMap(repoRoot, false);
}

function workspacePluginFor(entryMap: Map<string, string>): esbuild.Plugin {
  return {
    name: 'nextrush-workspace-dist',
    setup(build) {
      build.onResolve({ filter: /^(nextrush|@nextrush\/.+)$/ }, (args) => {
        const hit = entryMap.get(args.path);
        return hit ? { path: hit } : undefined;
      });
    },
  };
}

export async function measureTarget(
  repoRoot: string,
  target: BundleBudgetTarget
): Promise<BundleMeasurement & { readonly isolationInputs: Readonly<Record<string, IsolationInputMeta>> }> {
  const distMap = buildWorkspaceDistMap(repoRoot);
  const result = await esbuild.build({
    stdin: {
      contents: target.entrySource,
      resolveDir: repoRoot,
      sourcefile: `${target.id}.entry.ts`,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: target.platform,
    target: 'es2024',
    minify: true,
    treeShaking: true,
    metafile: true,
    mainFields: ['module', 'main'],
    conditions: ['import', 'default'],
    external: target.platform === 'node' ? ['node:*'] : [],
    plugins: [workspacePluginFor(distMap)],
  });

  if (result.outputFiles.length === 0) {
    throw new Error(`esbuild produced no output for ${target.id}`);
  }
  const file = result.outputFiles[0];
  const gzipped = gzipSync(file.contents, { level: 9 });
  return {
    id: target.id,
    minifiedBytes: file.contents.byteLength,
    gzipBytes: gzipped.byteLength,
    leakedAxMarkers: findLeakedAxMarkers(file.text),
    isolationInputs: extractMetafileInputs(result, target.id),
  };
}

function extractMetafileInputs(
  result: esbuild.BuildResult<esbuild.OutputFile>,
  targetId: string
): Record<string, IsolationInputMeta> {
  const metafile = result.metafile;
  if (metafile === undefined) {
    throw new Error(`esbuild produced no metafile for ${targetId} isolation measurement`);
  }
  const outputKey = Object.keys(metafile.outputs).at(0);
  if (outputKey === undefined) {
    throw new Error(`esbuild isolation build produced no output entry for ${targetId}`);
  }
  return metafile.outputs[outputKey].inputs;
}

export async function measureIsolationInputs(
  repoRoot: string,
  target: BundleBudgetTarget
): Promise<Record<string, IsolationInputMeta>> {
  const srcMap = buildWorkspaceEntryMap(repoRoot, true);
  const result = await esbuild.build({
    stdin: {
      contents: target.entrySource,
      resolveDir: repoRoot,
      sourcefile: `${target.id}.isolation.entry.ts`,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: target.platform,
    target: 'es2024',
    minify: true,
    treeShaking: true,
    metafile: true,
    mainFields: ['module', 'main'],
    conditions: ['import', 'default'],
    external: target.platform === 'node' ? ['node:*'] : [],
    plugins: [workspacePluginFor(srcMap)],
  });
  return extractMetafileInputs(result, target.id);
}

function buildColdMeasurementScript(coreDistUrl: string, routerDistUrl: string, runtimeWebDistUrl: string): string {
  return `import { createApp, compileApp } from '${coreDistUrl}';
import { createRouter } from '${routerDistUrl}';
import { buildNativeRouteTable } from '${runtimeWebDistUrl}';

const noop = () => {};
const WARMUP = ${String(COLD_N1000_WARMUP_RUNS)};
const TIMED = ${String(COLD_N1000_TIMED_RUNS)};

const tableOptions = {
  makeContext: () => ({}),
  onError: () => Promise.resolve(new Response(null, { status: 500 })),
  fallbackFetch: () => Promise.resolve(new Response(null, { status: 404 })),
};

function registerMix1(router) {
  for (let i = 0; i < 400; i++) router.get('/api/v1/static/resource-' + i + '/items', noop);
  for (let i = 0; i < 250; i++) router.get('/api/v1/svc-' + i + '/users/:id', noop);
  for (let i = 0; i < 150; i++) router.get('/api/v1/org-' + i + '/:orgId/teams/:teamId', noop);
  for (let i = 0; i < 150; i++) router.get('/api/v1/typed-' + i + '/:id<int>/item/:uuid<uuid>', noop);
  for (let i = 0; i < 50; i++) router.get('/files/bucket-' + i + '/*', noop);
}

function routeTableRun() {
  const router = createRouter();
  const t0 = performance.now();
  registerMix1(router);
  const t1 = performance.now();
  const compiled = router.compileRoutes();
  const t2 = performance.now();
  const matcher = router.compileMatcher(compiled);
  const t3 = performance.now();
  const ctx = { path: '/api/v1/org-10/acme/teams/42', originalPath: '/api/v1/org-10/acme/teams/42', params: {} };
  const id = matcher.matchRouteId('GET', '/api/v1/org-10/acme/teams/42', ctx);
  const t4 = performance.now();
  if (id < 2 || ctx.params.orgId !== 'acme' || ctx.params.teamId !== '42') {
    throw new Error('cold route-table sanity failed: id=' + id);
  }
  return {
    medianMs: t4 - t0,
    reg: t1 - t0,
    compile: t2 - t1,
    build: t4 - t2,
    compiledRoutes: compiled.length,
  };
}

function appLevelRun() {
  const app = createApp({ router: createRouter() });
  const t0 = performance.now();
  registerMix1(app);
  const t1 = performance.now();
  const compiled = compileApp(app);
  const t2 = performance.now();
  const table = buildNativeRouteTable(compiled, tableOptions);
  const t3 = performance.now();
  if (compiled.ir.routes.length < 1000 || table === undefined) {
    throw new Error('cold app-level sanity failed: routes=' + compiled.ir.routes.length);
  }
  return {
    medianMs: t3 - t1,
    reg: t1 - t0,
    compile: t2 - t1,
    build: t3 - t2,
    compiledRoutes: compiled.ir.routes.length,
  };
}

function median(xs) {
  const sorted = xs.slice().sort((a, b) => a - b);
  const n = sorted.length;
  return n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

function summarize(runs) {
  const totals = runs.map((x) => x.medianMs);
  return {
    medianMs: median(totals),
    minMs: Math.min(...totals),
    maxMs: Math.max(...totals),
    medianRegMs: median(runs.map((x) => x.reg)),
    medianCompileMs: median(runs.map((x) => x.compile)),
    medianBuildMs: median(runs.map((x) => x.build)),
    compiledRoutes: runs[0].compiledRoutes,
  };
}

function measureSuite(run) {
  for (let w = 0; w < WARMUP; w++) run();
  const runs = [];
  for (let r = 0; r < TIMED; r++) runs.push(run());
  return summarize(runs);
}

const routeTable = measureSuite(routeTableRun);
const appLevel = measureSuite(appLevelRun);

console.log(JSON.stringify({
  runtime: typeof Bun !== 'undefined' ? 'bun' : 'node',
  version: typeof Bun !== 'undefined' ? Bun.version : process.version,
  routeTable,
  appLevel,
}));
`;
}

function parseColdChildOutput(stdout: string, runtime: string): ColdStartMeasurement {
  const line = stdout
    .split('\n')
    .reverse()
    .find((candidate) => candidate.trimStart().startsWith('{'));
  if (line === undefined) {
    throw new Error(`cold.n1000 measurement under ${runtime} produced no JSON result`);
  }
  const parsed = JSON.parse(line) as {
    runtime: string;
    version: string;
    routeTable: Omit<ColdRuntimeResult, 'runtime' | 'version'>;
    appLevel: Omit<ColdRuntimeResult, 'runtime' | 'version'>;
  };
  return {
    routeTable: [{ ...parsed.routeTable, runtime: parsed.runtime, version: parsed.version }],
    appLevel: [{ ...parsed.appLevel, runtime: parsed.runtime, version: parsed.version }],
  };
}

export function measureColdStart(repoRoot: string): { node: ColdStartMeasurement; bun: ColdStartMeasurement } {
  const coreDist = path.resolve(repoRoot, 'packages/core/dist/index.js');
  const routerDist = path.resolve(repoRoot, 'packages/router/dist/index.js');
  const runtimeWebDist = path.resolve(repoRoot, 'packages/runtime/dist/web.js');
  if (!existsSync(coreDist) || !existsSync(routerDist) || !existsSync(runtimeWebDist)) {
    throw new Error(
      'cold.n1000 requires built dist outputs (packages/core/dist/index.js, packages/router/dist/index.js, packages/runtime/dist/web.js); run "pnpm build" first'
    );
  }

  const script = buildColdMeasurementScript(
    pathToFileURL(coreDist).href,
    pathToFileURL(routerDist).href,
    pathToFileURL(runtimeWebDist).href
  );
  const tempDir = mkdtempSync(path.join(tmpdir(), 'nextrush-cold-n1000-'));
  const scriptPath = path.join(tempDir, 'measure.mjs');
  writeFileSync(scriptPath, script, 'utf8');

  try {
    const nodeRes = spawnSync('node', [scriptPath], {
      encoding: 'utf8',
      timeout: COLD_N1000_CHILD_TIMEOUT_MS,
    });
    if (nodeRes.error !== undefined || nodeRes.status !== 0) {
      const detail =
        nodeRes.error?.message ??
        (typeof nodeRes.stderr === 'string' && nodeRes.stderr !== ''
          ? nodeRes.stderr
          : `exit code ${String(nodeRes.status)}`);
      throw new Error(`cold.n1000 measurement failed under node: ${detail}`);
    }
    const bunRes = spawnSync('bun', [scriptPath], {
      encoding: 'utf8',
      timeout: COLD_N1000_CHILD_TIMEOUT_MS,
    });
    if (bunRes.error !== undefined || bunRes.status !== 0) {
      const detail =
        bunRes.error?.message ??
        (typeof bunRes.stderr === 'string' && bunRes.stderr !== ''
          ? bunRes.stderr
          : `exit code ${String(bunRes.status)}`);
      throw new Error(`cold.n1000 measurement failed under bun: ${detail}`);
    }
    return {
      node: parseColdChildOutput(nodeRes.stdout, 'node'),
      bun: parseColdChildOutput(bunRes.stdout, 'bun'),
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const jsonMode = process.argv.includes('--json');

  const missingDist = REQUIRED_DIST_OUTPUTS.filter((rel) => !existsSync(path.join(repoRoot, rel)));
  if (missingDist.length > 0) {
    console.error(
      `Missing built dist output(s) required for bundle-size validation (run "pnpm build" first):\n` +
        missingDist.map((p) => `- ${p}`).join('\n')
    );
    process.exitCode = 1;
    return;
  }

  const pairs: { target: BundleBudgetTarget; measurement: BundleMeasurement }[] = [];
  const problems: string[] = [];

  for (const target of BUNDLE_TARGETS) {
    const measurement = await measureTarget(repoRoot, target);
    pairs.push({ target, measurement });
    problems.push(...evaluateBundleMeasurement(target, measurement));
    if (target.forbiddenModules !== undefined) {
      const srcInputs = await measureIsolationInputs(repoRoot, target);
      problems.push(
        ...findIsolationViolations(target.id, target.forbiddenModules, measurement.isolationInputs, repoRoot),
        ...findIsolationViolations(target.id, target.forbiddenModules, srcInputs, repoRoot)
      );
    }
  }

  const cold = measureColdStart(repoRoot);
  const coldGateResults = [...cold.node.routeTable, ...cold.bun.routeTable];
  problems.push(...evaluateColdBudget(coldGateResults, COLD_N1000_MAX_MEDIAN_MS));

  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          schema: 'nextrush.bundle-gate.v1',
          ok: problems.length === 0,
          targets: pairs.map(({ target: t, measurement: m }) => ({
            id: t.id,
            minifiedBytes: m.minifiedBytes,
            maxMinifiedBytes: t.maxMinifiedBytes,
            gzipBytes: m.gzipBytes,
            maxGzipBytes: t.maxGzipBytes,
            leakedAxMarkers: m.leakedAxMarkers,
          })),
          cold: {
            maxMedianMs: COLD_N1000_MAX_MEDIAN_MS,
            gatedLayer: 'route-table (register + compileRoutes + compileMatcher + first dynamic match; Judge Gate-4 methodology)',
            routeTable: coldGateResults,
            appLevelSupplementary: {
              layer: 'compileApp + buildNativeRouteTable (reported, not gated: exceeds 12 ms under normal desktop load on reference hardware; see Wave 4 worksheet)',
              node: cold.node.appLevel,
              bun: cold.bun.appLevel,
            },
          },
          problems,
        },
        null,
        2
      )
    );
  } else if (problems.length === 0) {
    const summary = pairs
      .map(
        ({ measurement: m }) =>
          `${m.id}: ${(m.minifiedBytes / 1024).toFixed(1)} kB min / ${(m.gzipBytes / 1024).toFixed(1)} kB gzip`
      )
      .join(' | ');
    const coldSummary = coldGateResults
      .map((r) => `${r.runtime} ${r.version} ${r.medianMs.toFixed(2)} ms [${r.minMs.toFixed(2)}..${r.maxMs.toFixed(2)}]`)
      .join(', ');
    const appSummary = [...cold.node.appLevel, ...cold.bun.appLevel]
      .map((r) => `${r.runtime} ${r.medianMs.toFixed(2)} ms`)
      .join(', ');
    console.log(
      `✅ Production bundle-size & zero-AX-bleed & isolation gate passed (${summary} | cold.n1000 route-table: ${coldSummary} <= ${String(COLD_N1000_MAX_MEDIAN_MS)} ms | app-level compileApp+buildNativeRouteTable (supplementary): ${appSummary})`
    );
  } else {
    console.error(
      '❌ Production bundle-size, AX tree-shaking, isolation, or cold-start gate failed:\n' +
        problems.map((p) => `- ${p}`).join('\n')
    );
  }

  if (problems.length > 0) {
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? '')).href) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}