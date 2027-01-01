import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SandboxManifest, SandboxModuleEntry } from '../src/lib/sandbox/contracts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEBSITE_ROOT = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(WEBSITE_ROOT, '..', '..');
const OUT_DIR = path.join(WEBSITE_ROOT, 'public', 'sandbox');

interface BunBuildResult {
  readonly success: boolean;
  readonly outputs: readonly { text(): Promise<string> }[];
  readonly logs: readonly { readonly message: string }[];
}

interface BunGlobalLike {
  build(options: {
    entrypoints: string[];
    target: 'browser';
    format: 'esm';
    minify: boolean;
    splitting: boolean;
    sourcemap: 'none';
  }): Promise<BunBuildResult>;
}

interface SandboxTarget {
  readonly specifier: string;
  readonly entry: string;
  readonly file: string;
}

const SANDBOX_TARGETS: readonly SandboxTarget[] = [
  { specifier: 'nextrush', entry: 'packages/nextrush/src/index.ts', file: 'nextrush.mjs' },
  { specifier: 'nextrush/fetch', entry: 'packages/nextrush/src/fetch.ts', file: 'nextrush-fetch.mjs' },
  { specifier: '@nextrush/core/compiler', entry: 'packages/core/src/compiler/index.ts', file: 'nextrush-compiler.mjs' },
  { specifier: 'nextrush/ax', entry: 'packages/nextrush/src/ax.ts', file: 'nextrush-ax.mjs' },
  { specifier: 'nextrush/class', entry: 'packages/nextrush/src/class.ts', file: 'nextrush-class.mjs' },
  { specifier: '@nextrush/errors', entry: 'packages/errors/src/index.ts', file: 'nextrush-errors.mjs' },
  { specifier: '@nextrush/cors', entry: 'packages/middleware/cors/src/index.ts', file: 'nextrush-cors.mjs' },
  { specifier: '@nextrush/helmet', entry: 'packages/middleware/helmet/src/index.ts', file: 'nextrush-helmet.mjs' },
  { specifier: '@nextrush/rate-limit', entry: 'packages/middleware/rate-limit/src/index.ts', file: 'nextrush-rate-limit.mjs' },
  { specifier: '@nextrush/request-id', entry: 'packages/middleware/request-id/src/index.ts', file: 'nextrush-request-id.mjs' },
  { specifier: '@nextrush/validation', entry: 'packages/middleware/validation/src/index.ts', file: 'nextrush-validation.mjs' },
  { specifier: '@nextrush/health', entry: 'packages/middleware/health/src/index.ts', file: 'nextrush-health.mjs' },
];

const NODE_IMPORT_RE = /(?:from\s+|import\s*\(|require\s*\()\s*['"](?:node:|bun:)[^'"]+['"]/;

function countPortableDirs(): number {
  const invariantPath = path.join(REPO_ROOT, 'scripts', 'validate-v5-invariants.ts');
  const content = readFileSync(invariantPath, 'utf8');
  const match = content.match(/const PORTABLE_DIRS: readonly string\[\] = \[([\s\S]*?)\];/);
  if (!match) {
    throw new Error('Could not locate PORTABLE_DIRS in scripts/validate-v5-invariants.ts');
  }
  const entries = match[1].match(/'packages\/[^']+'/g) ?? [];
  return entries.length;
}

async function buildTargets(): Promise<void> {
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  const modules: SandboxModuleEntry[] = [];

  const bunRuntime = (globalThis as { Bun?: BunGlobalLike }).Bun;
  if (!bunRuntime) {
    throw new Error('scripts/build-sandbox.ts must be executed with Bun.');
  }

  for (const target of SANDBOX_TARGETS) {
    const absEntry = path.join(REPO_ROOT, target.entry);
    const result = await bunRuntime.build({
      entrypoints: [absEntry],
      target: 'browser',
      format: 'esm',
      minify: true,
      splitting: false,
      sourcemap: 'none',
    });

    if (!result.success || result.outputs.length === 0) {
      const messages = result.logs.map((log) => log.message).join('\n');
      throw new Error(`Sandbox bundle failed for ${target.specifier}:\n${messages}`);
    }

    const code = await result.outputs[0].text();
    const leaked = code.match(NODE_IMPORT_RE);
    if (leaked) {
      throw new Error(
        `Runtime-independence violation in ${target.file}: found disallowed import ${leaked[0]}`,
      );
    }

    const outPath = path.join(OUT_DIR, target.file);
    writeFileSync(outPath, code, 'utf8');
    const sizeBytes = Buffer.byteLength(code, 'utf8');
    modules.push({ specifier: target.specifier, file: target.file, sizeBytes });
    console.log(`[sandbox] ${target.specifier.padEnd(22)} -> ${target.file} (${(sizeBytes / 1024).toFixed(1)} kB)`);
  }

  const workerEntry = path.join(WEBSITE_ROOT, 'src', 'lib', 'sandbox', 'worker.ts');
  const workerBuild = await bunRuntime.build({
    entrypoints: [workerEntry],
    target: 'browser',
    format: 'esm',
    minify: true,
    splitting: false,
    sourcemap: 'none',
  });
  if (!workerBuild.success || workerBuild.outputs.length === 0) {
    const messages = workerBuild.logs.map((log) => log.message).join('\n');
    throw new Error(`Sandbox worker bundle failed:\n${messages}`);
  }
  const workerCode = await workerBuild.outputs[0].text();
  writeFileSync(path.join(OUT_DIR, 'worker.js'), workerCode, 'utf8');
  console.log(`[sandbox] worker.ts              -> worker.js (${(Buffer.byteLength(workerCode, 'utf8') / 1024).toFixed(1)} kB)`);

  const esbuildPkgDir = path.join(WEBSITE_ROOT, 'node_modules', 'esbuild-wasm');
  const wasmSrc = path.join(esbuildPkgDir, 'esbuild.wasm');
  const browserSrc = path.join(esbuildPkgDir, 'esm', 'browser.min.js');
  if (!existsSync(wasmSrc) || !existsSync(browserSrc)) {
    throw new Error(`Missing esbuild-wasm assets in ${esbuildPkgDir}. Run pnpm install.`);
  }
  copyFileSync(wasmSrc, path.join(OUT_DIR, 'esbuild.wasm'));
  copyFileSync(browserSrc, path.join(OUT_DIR, 'esbuild-browser.mjs'));
  console.log('[sandbox] copied esbuild.wasm + esbuild-browser.mjs');

  const manifest: SandboxManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    modules,
    portableSourceCount: countPortableDirs(),
  };
  writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`[sandbox] manifest written with ${modules.length} modules (${manifest.portableSourceCount} PORTABLE_DIRS tracked)`);
}

await buildTargets();
