import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

let rootArg = process.cwd();
let rootSeen = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--root') {
    if (rootSeen) {
      console.error('Invalid usage: duplicate --root flag.');
      process.exit(2);
    }
    const value = args[i + 1];
    if (!value || value.startsWith('--')) {
      console.error('Invalid usage: --root requires a directory path.');
      process.exit(2);
    }
    rootArg = value;
    rootSeen = true;
    i++;
  } else if (arg.startsWith('--root=')) {
    if (rootSeen) {
      console.error('Invalid usage: duplicate --root flag.');
      process.exit(2);
    }
    const value = arg.slice('--root='.length);
    if (!value) {
      console.error('Invalid usage: --root= requires a non-empty directory path.');
      process.exit(2);
    }
    rootArg = value;
    rootSeen = true;
  } else {
    console.error(`Invalid usage: unknown argument '${arg}'.`);
    process.exit(2);
  }
}

const ROOT = resolve(rootArg);
if (!existsSync(ROOT) || !statSync(ROOT).isDirectory()) {
  console.error(`Invalid --root path: directory does not exist (${ROOT}).`);
  process.exit(2);
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.turbo',
  '.next',
  'coverage',
  'deploy-verification',
]);

const SAME_LINE_HISTORICAL_RE =
  /\/\/\s*Superseded\b|\*\(Superseded\b|\*\(Removed\b|`🗑️ Removed \(superseded\)`|~~[^~]+~~|\bM-03\b.*superseded|\bsuperseded\b.*\bM-03\b|\bRemoved\s*\/\s*Superseded\b/i;

const ACTIVE_RFC_PATHS = new Set([
  'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md',
  'docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md',
  'docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md',
  'docs/RFC/framework-composition/060-ir-platform-lock.md',
  'docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md',
  'docs/audits/03-gap-checklist.md',
  'openspec/README.md',
]);

const DEAD_ROUTE_CAPS_RE =
  /\b(?:NEEDS_QUERY|NEEDS_HEADERS|NEEDS_COOKIES|NEEDS_BODY|NEEDS_STATE|NEEDS_SIGNAL|HAS_ASYNC_STAGE|HAS_ERROR_BOUNDARY|HAS_RESPONSE_SCHEMA|IS_CONSTANT_RESPONSE)\b/;

const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const CHECKS = [
  {
    id: 'telemetry-worker-subpath',
    pattern: /@nextrush\/telemetry\/worker\b/,
    scope: (rel) =>
      (!rel.includes('__tests__/') &&
        (rel.startsWith('packages/') || rel.startsWith('apps/website/content/docs/'))) ||
      ACTIVE_RFC_PATHS.has(rel),
  },
  {
    id: 'observe-worker-subpath',
    pattern: /@nextrush\/observe\/worker\b|"\.\/worker"\s*:/,
    scope: (rel) =>
      (!rel.includes('__tests__/') &&
        (rel.startsWith('packages/telemetry/') ||
          rel.startsWith('packages/observe/') ||
          rel.startsWith('apps/website/content/docs/'))) ||
      ACTIVE_RFC_PATHS.has(rel),
  },
  {
    id: 'telemetry-worker-prose-doc',
    pattern: /\.\/worker\b/,
    scope: (rel) =>
      rel === 'packages/telemetry/ARCHITECTURE.md' ||
      rel === 'packages/observe/ARCHITECTURE.md' ||
      rel === 'docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md' ||
      rel === 'docs/audits/03-gap-checklist.md',
  },
  {
    id: 'telemetry-stale-test-option',
    pattern: /\bworker\s*:\s*\{\s*enabled\s*:|\btransport\s*:\s*\{\s*mode\s*:/,
    scope: (rel) => rel.startsWith('packages/telemetry/src/__tests__/'),
  },
  {
    id: 'telemetry-worker-stats',
    pattern: /\bworkerStats\b/,
    scope: (rel) =>
      (!rel.includes('__tests__/') &&
        (rel.startsWith('packages/') || rel.startsWith('apps/website/content/docs/'))) ||
      ACTIVE_RFC_PATHS.has(rel),
  },
  {
    id: 'telemetry-transport-options',
    pattern: /\bTransportOptions\b/,
    scope: (rel) =>
      (!rel.includes('__tests__/') &&
        (rel.startsWith('packages/telemetry/') ||
          rel.startsWith('packages/observe/') ||
          rel.startsWith('packages/types/') ||
          rel.startsWith('packages/core/'))) ||
      rel === 'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md',
  },
  {
    id: 'dead-execution-tier-literal',
    pattern: /['"`](?:bun-native|tier2-aot|tier1-data|static-template|onion-fallback)['"`]/,
    scope: (rel) => rel.startsWith('packages/') && !rel.includes('__tests__/') && !TEST_FILE_RE.test(rel),
  },
  {
    id: 'dead-route-caps-bit',
    pattern: DEAD_ROUTE_CAPS_RE,
    scope: (rel) =>
      (rel.startsWith('packages/') && !rel.includes('__tests__/') && !TEST_FILE_RE.test(rel)) ||
      rel.startsWith('apps/website/content/docs/') ||
      ACTIVE_RFC_PATHS.has(rel),
  },
  {
    id: 'removed-runtime-cap-shared-array-buffer',
    pattern: /\bsharedArrayBuffer\b/,
    scope: (rel) =>
      rel === 'packages/types/src/runtime.ts' ||
      rel === 'packages/runtime/src/detection.ts' ||
      rel === 'packages/runtime/src/profiles.ts' ||
      rel.startsWith('apps/website/content/docs/reference/(core-routing)/') ||
      rel === 'docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md',
  },
  {
    id: 'removed-runtime-cap-workers-doc',
    pattern: /\bworkers\s*:\s*(?:boolean|true|false|\{)|"workers"\s*:|\|\s*`workers`\s*\|/,
    scope: (rel) =>
      rel === 'apps/website/content/docs/reference/(core-routing)/runtime.mdx' ||
      rel === 'apps/website/content/docs/reference/(core-routing)/types.mdx',
  },
];

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (
      entry.isFile() &&
      /\.(?:ts|tsx|mts|cts|js|mjs|cjs|json|mdx|md)$/.test(entry.name) &&
      (!TEST_FILE_RE.test(entry.name) || dir.replaceAll('\\', '/').includes('/telemetry/src/__tests__'))
    ) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  ...walkFiles(join(ROOT, 'packages')),
  ...walkFiles(join(ROOT, 'apps/website/content/docs')),
  ...Array.from(ACTIVE_RFC_PATHS)
    .map((rel) => join(ROOT, rel))
    .filter((full) => existsSync(full)),
];

const violations = [];
for (const file of files) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  const activeChecks = CHECKS.filter((c) => c.scope(rel));
  if (activeChecks.length === 0) continue;

  const isHistoricalDoc =
    ACTIVE_RFC_PATHS.has(rel) ||
    rel === 'packages/telemetry/ARCHITECTURE.md' ||
    rel === 'packages/observe/ARCHITECTURE.md';
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isHistoricalDoc && SAME_LINE_HISTORICAL_RE.test(line)) {
      continue;
    }
    for (const check of activeChecks) {
      if (check.pattern.test(line)) {
        violations.push(`${rel}:${i + 1}: [${check.id}] ${line.trim()}`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`Foundation legacy purge gate failed (${violations.length} violation(s)):`);
  for (const v of violations) {
    console.error(`  ${v}`);
  }
  process.exit(1);
}

console.log(`Foundation legacy purge gate passed (0 violations across ${files.length} files).`);
