import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';
import { resolveInstallableRange } from '../../tools/tsdown/catalog-range.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '../../');

/** Read a workspace package's version from its own package.json. */
function readVer(...segments: string[]): string {
  try {
    return JSON.parse(readFileSync(join(ROOT, ...segments, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

// Every @nextrush/* (+ nextrush) package this scaffolder can emit into a generated
// package.json, mapped to its OWN workspace directory. Read independently — NOT proxied
// through one shared "core"/"mw" scalar (see RFC-021 / ADR-0011: the changeset `fixed`
// group deliberately excludes most of these; @nextrush/dev, the middleware packages, and
// the bun/deno adapters version independently of `nextrush`).
const PACKAGE_VERSION_SOURCES: Record<string, string[]> = {
  nextrush: ['packages', 'nextrush'],
  '@nextrush/types': ['packages', 'types'],
  '@nextrush/class': ['packages', 'class'],
  '@nextrush/dev': ['packages', 'dev'],
  '@nextrush/cors': ['packages', 'middleware', 'cors'],
  '@nextrush/body-parser': ['packages', 'middleware', 'body-parser'],
  '@nextrush/helmet': ['packages', 'middleware', 'helmet'],
  '@nextrush/rate-limit': ['packages', 'middleware', 'rate-limit'],
  '@nextrush/compression': ['packages', 'middleware', 'compression'],
  '@nextrush/request-id': ['packages', 'middleware', 'request-id'],
  '@nextrush/adapter-bun': ['packages', 'adapters', 'bun'],
  '@nextrush/adapter-deno': ['packages', 'adapters', 'deno'],
};

// Build-time-injected per-package fallback map (used only when a live registry probe fails
// or times out — see npm-version.ts). Every entry is this package's OWN resolved version,
// never a proxy for another package's version.
const FALLBACK_VERSIONS: Record<string, string> = {};
for (const [pkgName, segments] of Object.entries(PACKAGE_VERSION_SOURCES)) {
  FALLBACK_VERSIONS[pkgName] = '^' + readVer(...segments);
}

// create-nextrush's own toolchain devDependency versions, single-sourced into the
// generated project (see task 5.3 / F-07): typescript / @types/node must not drift from
// what this scaffolder itself uses and tests against. `oxlint` joins the same policy:
// the emitted `.oxlintrc.json` is dependency-free JSON, so `oxlint` alone runs the
// generated lint gate — its range comes from the repo pin, never an inline literal.
const OWN_PKG_JSON = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')) as {
  version: string;
  devDependencies: Record<string, string>;
};
const ROOT_PKG_JSON = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  devDependencies?: Record<string, string>;
};

export default defineConfig({
  // Restore class names in the emitted chunk: `err.name` is public API, and rolldown's
  // `var X = class X` shape is renamed by downstream esbuild transforms.
  // See tools/tsdown/keep-class-names.mjs.
  plugins: [keepClassNames()],
  entry: ['src/index.ts'],
  format: ['esm'],
  // Keep the published entry shape (./dist/index.js + ./dist/index.d.ts) exactly as
  // package.json declares it — tsdown otherwise emits .mjs/.d.mts.
  outExtensions: () => ({ js: '.js', dts: '.d.ts' }),
  dts: true,
  clean: true,
  target: 'node24',
  sourcemap: true,
  splitting: false,
  define: {
    __VERSION__: JSON.stringify(OWN_PKG_JSON.version),
    __FALLBACK_VERSIONS__: JSON.stringify(FALLBACK_VERSIONS),
    __TYPESCRIPT_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['typescript'], 'typescript', __dirname, '^7.0.2')
    ),
    __TYPES_NODE_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['@types/node'], '@types/node', __dirname, '^24.0.0')
    ),
    // `vitest` is declared as `catalog:testing` in this manifest, which resolves only
    // inside the workspace. Generated projects are standalone, so inject the catalog's
    // concrete installed version — never the protocol (see tools/tsdown/catalog-range.mjs).
    __VITEST_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['vitest'], 'vitest', ROOT, '^5.0.5')
    ),
    // Third-party `dotenv` fallback for generated Node/Bun projects — single-sourced from
    // this package's own devDependencies (dotenv is not a workspace package, so it can't
    // join PACKAGE_VERSION_SOURCES). Mirrors the typescript/vitest single-sourcing pattern.
    __DOTENV_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['dotenv'], 'dotenv', __dirname, '^17.4.2')
    ),
    // Oxlint companion to the emitted `.oxlintrc.json` — single-sourced from the ROOT
    // manifest's toolchain catalog. The root declares it as `catalog:tooling`, which
    // resolves only inside this workspace; a generated project is standalone, so the
    // injected range must be the catalog's concrete resolved version, never the
    // workspace-only `catalog:` protocol.
    __OXLINT_RANGE__: JSON.stringify(
      resolveInstallableRange(ROOT_PKG_JSON.devDependencies?.['oxlint'], 'oxlint', ROOT, '1.83.0')
    ),
  },
});
