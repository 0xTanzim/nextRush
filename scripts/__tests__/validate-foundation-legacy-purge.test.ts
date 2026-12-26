import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'bun:test';

const SCRIPT_PATH = resolve(import.meta.dir, '../validate-foundation-legacy-purge.mjs');

function runGate(rootDir: string) {
  return spawnSync('node', [SCRIPT_PATH, '--root', rootDir], {
    encoding: 'utf8',
  });
}

function withFixture(files: Record<string, string>, fn: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), 'nr-legacy-purge-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(root, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    }
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('validate-foundation-legacy-purge', () => {
  it('passes clean fixture containing unrelated live symbols', () => {
    withFixture(
      {
        'packages/otel/src/transport/otlp-http.ts': 'export interface OtlpHttpTransportOptions { url: string; }\n',
        'packages/middleware/logger/src/index.ts': 'export type BatchTransportOptions = { size: number };\n',
        'packages/runtime/src/detection.ts': "export const EDGE = 'cloudflare-workers';\n",
        'apps/website/content/docs/reference/(core-routing)/runtime.mdx':
          'interface RuntimeCapabilities {\n  fetch: boolean;\n  cryptoSubtle: boolean;\n}\n',
      },
      (root) => {
        const res = runGate(root);
        expect(res.status).toBe(0);
        expect(res.stdout).toContain('0 violations');
      },
    );
  });

  it('allows historical RFC lines and live symbols without false positives', () => {
    withFixture(
      {
        'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md': [
          '// Superseded: TransportOptions and telemetry/worker were purged (see M-03).',
          '| `M-03` | Off-thread worker | `🗑️ Removed (superseded)` | Purged `@nextrush/telemetry/worker` |',
          '`@nextrush/telemetry/cls` remains live.',
          'export interface OtlpHttpTransportOptions { url: string; }',
        ].join('\n'),
        'docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md': [
          '  // *(Superseded in IR v2 — IS_CONSTANT_RESPONSE removed)*',
          '  NEEDS_PARAMS: 1 << 0,',
        ].join('\n'),
      },
      (root) => {
        const res = runGate(root);
        expect(res.status).toBe(0);
        expect(res.stdout).toContain('0 violations');
      },
    );
  });

  it('exits 2 on missing --root value, --root=, unknown flags, duplicate --root, or non-existent directory', () => {
    for (const argv of [
      ['--root'],
      ['--root='],
      ['--root', '/tmp/nr-definitely-missing-dir-xyz'],
      ['--root=/tmp/nr-definitely-missing-dir-xyz'],
      ['--root', '/tmp', '--root', '/tmp'],
      ['--rrot'],
    ]) {
      const res = spawnSync('node', [SCRIPT_PATH, ...argv], { encoding: 'utf8' });
      expect(res.status).toBe(2);
    }
  });

  it('rejects historical-exemption spoofing on adjacent lines and backtick tier literals', () => {
    withFixture(
      {
        'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md':
          'The old CLI flag was removed in v2.\nexport interface TransportOptions { mode: "worker"; }\n',
        'packages/core/src/ir.ts': 'const t = `bun-native`;\n',
        'packages/core/src/x.mts': 'export const c = RouteCaps.NEEDS_QUERY;\n',
      },
      (root) => {
        const res = runGate(root);
        expect(res.status).toBe(1);
        expect(res.stderr).toContain('055-telemetry-otel-and-multi-runtime-profiling.md:2:');
        expect(res.stderr).toContain('packages/core/src/ir.ts:1:');
        expect(res.stderr).toContain('packages/core/src/x.mts:1:');
      },
    );
  });

  it.each([
    [
      'telemetry/worker import',
      'packages/core/src/example.ts',
      "import '@nextrush/telemetry/worker';\n",
    ],
    [
      'observe/worker subpath',
      'packages/observe/package.json',
      '{"exports":{"./worker":"./dist/worker.js"}}\n',
    ],
    [
      'workerStats field',
      'packages/telemetry/src/types.ts',
      'export interface Snap { workerStats?: unknown; }\n',
    ],
    [
      'telemetry TransportOptions',
      'packages/telemetry/src/types.ts',
      'export interface TransportOptions { mode: string; }\n',
    ],
    [
      'dead ExecutionTier literal bun-native',
      'packages/dev/src/ir.ts',
      "const tier = 'bun-native';\n",
    ],
    [
      'dead ExecutionTier literal tier2-aot',
      'packages/core/src/ir.ts',
      "const tier = 'tier2-aot';\n",
    ],
    [
      'dead ExecutionTier literal tier1-data',
      'packages/ax/src/ir.ts',
      "const tier = 'tier1-data';\n",
    ],
    [
      'dead ExecutionTier literal static-template',
      'packages/core/src/ir.ts',
      "const tier = 'static-template';\n",
    ],
    [
      'dead ExecutionTier literal onion-fallback',
      'packages/dev/src/ir.ts',
      "const tier = 'onion-fallback';\n",
    ],
    [
      'dead RouteCaps NEEDS_QUERY in package src',
      'packages/types/src/app-ir.ts',
      'export const RouteCaps = { NEEDS_QUERY: 1 << 1 };\n',
    ],
    [
      'dead RouteCaps IS_CONSTANT_RESPONSE in active RFC',
      'docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md',
      'IS_CONSTANT_RESPONSE: 1 << 12,\n',
    ],
    [
      'dead RouteCaps NEEDS_COOKIES in RFC-059',
      'docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md',
      'caps include NEEDS_COOKIES\n',
    ],
    [
      'unannotated TransportOptions in RFC-055',
      'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md',
      'export interface TransportOptions {\n',
    ],
    [
      'sharedArrayBuffer in runtime capabilities source',
      'packages/types/src/runtime.ts',
      'export interface RuntimeCapabilities { readonly sharedArrayBuffer: boolean; }\n',
    ],
    [
      'workers in website runtime.mdx',
      'apps/website/content/docs/reference/(core-routing)/runtime.mdx',
      'interface RuntimeCapabilities {\n  workers: boolean;\n}\n',
    ],
    [
      'workers table row in website runtime.mdx',
      'apps/website/content/docs/reference/(core-routing)/runtime.mdx',
      '| `workers` | ✅ | ✅ |\n',
    ],
    [
      'workers JSON key in website runtime.mdx',
      'apps/website/content/docs/reference/(core-routing)/runtime.mdx',
      '"workers": true\n',
    ],
    [
      'stale ./worker prose in packages/telemetry/ARCHITECTURE.md',
      'packages/telemetry/ARCHITECTURE.md',
      'Public entry points: `.`, `./worker`\n',
    ],
    [
      'stale worker option in telemetry test fixture',
      'packages/telemetry/src/__tests__/sample.test.ts',
      'createTelemetry({ worker: { enabled: false } });\n',
    ],
    [
      'stale transport option in telemetry test fixture',
      'packages/telemetry/src/__tests__/sample.test.ts',
      "createTelemetry({ transport: { mode: 'inline' } });\n",
    ],
    [
      'worker historical-marker spoofing on live ./worker line',
      'packages/telemetry/ARCHITECTURE.md',
      'Use `./worker` for offload *(worker pool supported)*\n',
    ],
  ])('rejects %s with exit 1 and file:line diagnostic', (_label, relPath, content) => {
    withFixture({ [relPath]: content }, (root) => {
      const res = runGate(root);
      expect(res.status).toBe(1);
      expect(res.stderr).toContain(`${relPath}:`);
    });
  });
});
