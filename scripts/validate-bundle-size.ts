/// <reference types="node" />

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

export interface BundleBudgetTarget {
  readonly id: string;
  readonly description: string;
  readonly entrySource: string;
  readonly platform: 'neutral' | 'node';
  readonly maxMinifiedBytes: number;
  readonly maxGzipBytes: number;
}

export interface BundleMeasurement {
  readonly id: string;
  readonly minifiedBytes: number;
  readonly gzipBytes: number;
  readonly leakedAxMarkers: readonly string[];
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

export const BUNDLE_TARGETS: readonly BundleBudgetTarget[] = Object.freeze([
  {
    id: 'router-leaf',
    description: 'Standalone @nextrush/router root import (Web-neutral)',
    entrySource:
      "import { createRouter } from '@nextrush/router'; const r = createRouter(); r.get('/users/:id', (c) => c.json({ id: c.params.id })); export default r;",
    platform: 'neutral',
    maxMinifiedBytes: 68_500,
    maxGzipBytes: 23_500,
  },
  {
    id: 'di-leaf',
    description: 'Standalone @nextrush/di root import (Web-neutral)',
    entrySource:
      "import { createContainer } from '@nextrush/di'; const c = createContainer(); export default c;",
    platform: 'neutral',
    maxMinifiedBytes: 42_500,
    maxGzipBytes: 13_600,
  },
  {
    id: 'cookies-leaf',
    description: 'Standalone @nextrush/cookies root import (decoupled from @nextrush/runtime)',
    entrySource:
      "import { cookies, signedCookies } from '@nextrush/cookies'; export default [cookies(), signedCookies({ secret: 'test-secret-0123456789' })];",
    platform: 'neutral',
    maxMinifiedBytes: 25_500,
    maxGzipBytes: 9_800,
  },
  {
    id: 'edge-core-router',
    description: 'Minimal Web-portable @nextrush/core + @nextrush/router fetch app',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default { fetch: app.fetch };",
    platform: 'neutral',
    maxMinifiedBytes: 233_000,
    maxGzipBytes: 78_000,
  },
  {
    id: 'node-root',
    description: 'Default nextrush functional meta-package root import (Node)',
    entrySource:
      "import { createApp } from 'nextrush'; const app = createApp(); app.get('/health', (c) => c.json({ ok: true })); export default app;",
    platform: 'node',
    maxMinifiedBytes: 257_500,
    maxGzipBytes: 85_500,
  },
  {
    id: 'edge-adapter',
    description: 'Web-portable @nextrush/adapter-edge + @nextrush/core + @nextrush/router fetch handler',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { createFetchHandler } from '@nextrush/adapter-edge'; const app = createApp({ router: createRouter() }); app.get('/health', (c) => c.json({ ok: true })); export default { fetch: createFetchHandler(app) };",
    platform: 'neutral',
    maxMinifiedBytes: 237_500,
    maxGzipBytes: 78_700,
  },
  {
    id: 'class-di',
    description: '@nextrush/class controller + @nextrush/di + @nextrush/core + @nextrush/router',
    entrySource:
      "import { createApp } from '@nextrush/core'; import { createRouter } from '@nextrush/router'; import { Controller, Get, registerControllers } from '@nextrush/class'; @Controller('/h') class H { @Get() ok() { return { ok: true }; } } const app = createApp({ router: createRouter() }); registerControllers(app, [H]); export default app;",
    platform: 'neutral',
    maxMinifiedBytes: 337_500,
    maxGzipBytes: 110_500,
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

const REQUIRED_DIST_OUTPUTS: readonly string[] = [
  'packages/types/dist/index.js',
  'packages/errors/dist/index.js',
  'packages/router/dist/index.js',
  'packages/middleware/cookies/dist/index.js',
  'packages/di/dist/index.js',
  'packages/runtime/dist/index.js',
  'packages/stream/dist/index.js',
  'packages/core/dist/index.js',
  'packages/adapters/node/dist/index.js',
  'packages/adapters/edge/dist/index.js',
  'packages/class/dist/index.js',
  'packages/nextrush/dist/index.js',
];

function buildWorkspaceDistMap(repoRoot: string): Map<string, string> {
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
          exports?: Record<string, string | { import?: string; default?: string }>;
        };
        if (pkg.name) {
          if (pkg.exports && typeof pkg.exports === 'object') {
            for (const [subpath, target] of Object.entries(pkg.exports)) {
              const rel =
                typeof target === 'string' ? target : (target.import ?? target.default);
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

export async function measureTarget(
  repoRoot: string,
  target: BundleBudgetTarget
): Promise<BundleMeasurement> {
  const distMap = buildWorkspaceDistMap(repoRoot);
  const workspacePlugin: esbuild.Plugin = {
    name: 'nextrush-workspace-dist',
    setup(build) {
      build.onResolve({ filter: /^(nextrush|@nextrush\/.+)$/ }, (args) => {
        const hit = distMap.get(args.path);
        return hit ? { path: hit } : undefined;
      });
    },
  };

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
    mainFields: ['module', 'main'],
    conditions: ['import', 'default'],
    external: target.platform === 'node' ? ['node:*'] : [],
    plugins: [workspacePlugin],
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
  };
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
  }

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
    console.log(`✅ Production bundle-size & zero-AX-bleed gate passed (${summary})`);
  } else {
    console.error(
      '❌ Production bundle-size or AX tree-shaking gate failed:\n' +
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
