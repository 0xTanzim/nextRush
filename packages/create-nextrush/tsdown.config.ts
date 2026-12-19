import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';
import { keepClassNames } from '../../tools/tsdown/keep-class-names.mjs';
import { resolveInstallableRange } from '../../tools/tsdown/catalog-range.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '../../');

function readVer(...segments: string[]): string {
  try {
    return JSON.parse(readFileSync(join(ROOT, ...segments, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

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

const FALLBACK_VERSIONS: Record<string, string> = {};
for (const [pkgName, segments] of Object.entries(PACKAGE_VERSION_SOURCES)) {
  FALLBACK_VERSIONS[pkgName] = '^' + readVer(...segments);
}

const OWN_PKG_JSON = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')) as {
  version: string;
  devDependencies: Record<string, string>;
};
const ROOT_PKG_JSON = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  devDependencies?: Record<string, string>;
};

export default defineConfig({
  plugins: [keepClassNames()],
  entry: ['src/index.ts'],
  format: ['esm'],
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
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['typescript'], 'typescript', __dirname, '^7.1.2')
    ),
    __TYPES_NODE_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['@types/node'], '@types/node', __dirname, '^24.0.0')
    ),
    __VITEST_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['vitest'], 'vitest', ROOT, '^5.1.2')
    ),
    __DOTENV_RANGE__: JSON.stringify(
      resolveInstallableRange(OWN_PKG_JSON.devDependencies['dotenv'], 'dotenv', __dirname, '^18.0.10')
    ),
    __OXLINT_RANGE__: JSON.stringify(
      resolveInstallableRange(ROOT_PKG_JSON.devDependencies?.['oxlint'], 'oxlint', ROOT, '1.98.0')
    ),
  },
});
