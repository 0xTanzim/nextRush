/// <reference types="node" />

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface V5Violation {
  readonly rule:
    | 'no-deprecated-tag'
    | 'no-deprecated-disable'
    | 'symbol-for-owner'
    | 'l1-node-import'
    | 'deadline-raw-register'
    | 'phase3-boundary'
    | 'workflow-test-name';
  readonly file: string;
  readonly detail: string;
}

const SYMBOL_FOR_OWNER_ALLOWLIST: readonly string[] = [
  'packages/types/src/',
  'packages/di/src/metadata.ts',
  'packages/di/src/types.ts',
  'packages/class/src/types.ts',
  'packages/adapters/node/src/context.ts',
  'packages/middleware/form-data/src/storage/memory.ts',
  'packages/dev/src/app-entry/load-app-entry.ts',
  'packages/dev/src/errors.ts',
  'packages/create-nextrush/src/errors.ts',
  'packages/cls/src/store.ts',
  'packages/runtime/src/wait-until.ts',
];

const PORTABLE_DIRS: readonly string[] = [
  'packages/types/src',
  'packages/shared/src',
  'packages/ax/src',
  'packages/observe/src',
  'packages/errors/src',
  'packages/di/src',
  'packages/class/src',
  'packages/cls/src',
  'packages/core/src',
  'packages/router/src',
  'packages/runtime/src',
  'packages/stream/src',
  'packages/telemetry/src/core',
  'packages/middleware/body-parser/src',
  'packages/middleware/cookies/src',
  'packages/middleware/cors/src',
  'packages/middleware/csrf/src',
  'packages/middleware/form-data/src',
  'packages/middleware/health/src',
  'packages/middleware/helmet/src',
  'packages/middleware/logger/src',
  'packages/middleware/openapi/src',
  'packages/middleware/rate-limit/src',
  'packages/middleware/request-id/src',
  'packages/middleware/security/src',
  'packages/middleware/validation/src',
  'packages/extensions/events/src',
  'packages/adapters/edge/src',
];

const NODE_IMPORT_EXCEPTIONS = new Set<string>([
  'packages/cls/src/index.ts',
  'packages/middleware/form-data/src/storage/disk.ts',
]);

const NODE_BUILTINS =
  'assert|async_hooks|buffer|child_process|cluster|crypto|dgram|dns|events|fs|http|http2|https|module|net|os|path|perf_hooks|process|querystring|readline|stream|string_decoder|timers|tls|tty|url|util|v8|vm|worker_threads|zlib';
const NODE_IMPORT_RE = new RegExp(
  `(?:from\\s+['"](?:node:[^'"]+|(?:${NODE_BUILTINS})(?:/[^'"]+)?)['"]|import\\s*\\(\\s*['"](?:node:[^'"]+|(?:${NODE_BUILTINS})(?:/[^'"]+)?)['"]\\s*\\))`
);
const UNGUARDED_PROCESS_RE = /(?<![.\w$])process\.(?:env|versions|argv|cwd|exit|nextTick|platform|arch|pid|stdout|stderr)\b/;
const COMMENT_OR_STRING_RE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;
const DEPRECATED_TAG_RE = /@deprecated\b/;
const DEPRECATED_DISABLE_RE = /(?:eslint|oxlint)-disable[^\n]*no-deprecated/;
const SYMBOL_FOR_RE = /Symbol\.for\(\s*['"][^'"]+['"]\s*\)/g;
const PROCESS_GUARD_RE = /typeof\s+process\s*[!=]==?\s*['"]undefined['"]/;
const EARLY_RETURN_PROCESS_GUARD_RE =
  /if\s*\(\s*typeof\s+process\s*===?\s*['"]undefined['"]\s*\)\s*(?:return|throw)\b/;
const DEADLINE_RAW_REGISTER_RE = /\.(?:registerArg|registerId)\s*\(/;
const DEADLINE_RAW_ALLOW = new Set<string>(['packages/runtime/src/deadline-scheduler.ts']);
const PHASE3_BOUNDARY_RE = /\b(?:detectAnomal\w*|anomal(?:y|ies)|timeSeriesWindow)\b/i;
const WORKFLOW_TEST_NAME_RE =
  /(?:^|[-_.])(?:wave\d+|stage\d+|m\d+(?:-\d+)?|s\d+|phase\d+|step\d+|issue\d+)(?:[-_.]|$)/i;

function hasUnguardedProcessAccess(source: string): boolean {
  const stripped = source.replace(COMMENT_OR_STRING_RE, (m) => ' '.repeat(m.length));
  const matches = stripped.matchAll(new RegExp(UNGUARDED_PROCESS_RE.source, 'g'));
  for (const match of matches) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const windowStart = Math.max(0, start - 160);
    const strippedBefore = stripped.slice(windowStart, start);
    const stmtBoundary = Math.max(
      strippedBefore.lastIndexOf(';'),
      strippedBefore.lastIndexOf('}'),
      strippedBefore.lastIndexOf('{')
    );
    const stmtStart = stmtBoundary === -1 ? windowStart : windowStart + stmtBoundary + 1;
    if (PROCESS_GUARD_RE.test(source.slice(stmtStart, end + 40))) continue;

    let guarded = false;
    let depth = 0;
    for (let i = start - 1; i >= 0; i--) {
      const ch = stripped[i];
      if (ch === '}') {
        depth++;
      } else if (ch === '{') {
        if (depth > 0) {
          depth--;
        } else {
          const headerStart = Math.max(0, i - 160);
          const headerStripped = stripped.slice(headerStart, i);
          const prevSep = Math.max(
            headerStripped.lastIndexOf(';'),
            headerStripped.lastIndexOf('{'),
            headerStripped.lastIndexOf('}')
          );
          const condStart = prevSep === -1 ? headerStart : headerStart + prevSep + 1;
          if (PROCESS_GUARD_RE.test(source.slice(condStart, i))) {
            guarded = true;
            break;
          }
          if (EARLY_RETURN_PROCESS_GUARD_RE.test(source.slice(i + 1, start))) {
            guarded = true;
            break;
          }
        }
      }
    }
    if (!guarded) return true;
  }
  return false;
}

export function checkV5InvariantsInSource(
  relPath: string,
  source: string,
  options: { readonly checkPortableNodeImport?: boolean } = {}
): V5Violation[] {
  const violations: V5Violation[] = [];
  const normalized = relPath.replaceAll('\\', '/');
  const isTestPath =
    normalized.includes('/__tests__/') || /\.(?:test|spec)\.[^/]+$/.test(normalized);
  if (isTestPath) {
    const basename = path.posix.basename(normalized);
    const markerMatch = WORKFLOW_TEST_NAME_RE.exec(basename);
    if (markerMatch !== null) {
      violations.push({
        rule: 'workflow-test-name',
        file: normalized,
        detail: `Test filename contains workflow marker "${markerMatch[0].replace(/^[-_.]+|[-_.]+$/g, '')}"; rename to a durable behavior-first name.`,
      });
    }
  }

  if (!normalized.includes('/__tests__/') && DEPRECATED_TAG_RE.test(source)) {
    violations.push({
      rule: 'no-deprecated-tag',
      file: normalized,
      detail: 'Found @deprecated tag in owned v5 source',
    });
  }

  if (DEPRECATED_DISABLE_RE.test(source)) {
    violations.push({
      rule: 'no-deprecated-disable',
      file: normalized,
      detail: 'Found no-deprecated lint suppression comment',
    });
  }

  if (
    !normalized.includes('/__tests__/') &&
    !SYMBOL_FOR_OWNER_ALLOWLIST.some((prefix) => normalized.startsWith(prefix))
  ) {
    const matches = source.match(SYMBOL_FOR_RE);
    if (matches !== null) {
      violations.push({
        rule: 'symbol-for-owner',
        file: normalized,
        detail: `Inline ${matches[0]} outside canonical Symbol.for owner allowlist`,
      });
    }
  }

  if (
    options.checkPortableNodeImport === true &&
    !normalized.includes('/__tests__/') &&
    !NODE_IMPORT_EXCEPTIONS.has(normalized)
  ) {
    const nodeMatch = NODE_IMPORT_RE.exec(source);
    if (nodeMatch !== null) {
      violations.push({
        rule: 'l1-node-import',
        file: normalized,
        detail: `Portable package must not import Node built-ins: ${nodeMatch[0]}`,
      });
    } else if (
      hasUnguardedProcessAccess(source)
    ) {
      violations.push({
        rule: 'l1-node-import',
        file: normalized,
        detail: 'Portable package accesses process.* without a typeof process !== "undefined" guard',
      });
    }
  }

  if (!normalized.includes('/__tests__/')) {
    const stripped = source.replace(COMMENT_OR_STRING_RE, (m) => ' '.repeat(m.length));
    if (!DEADLINE_RAW_ALLOW.has(normalized) && DEADLINE_RAW_REGISTER_RE.test(stripped)) {
      violations.push({
        rule: 'deadline-raw-register',
        file: normalized,
        detail:
          'Production code must call tryRegisterArg(...) and handle -1; registerArg/registerId throw RangeError at capacity.',
      });
    }
    const phase3Match = PHASE3_BOUNDARY_RE.exec(stripped);
    if (phase3Match !== null) {
      violations.push({
        rule: 'phase3-boundary',
        file: normalized,
        detail: `Phase 3 analytics/anomaly symbol "${phase3Match[0]}" is out of scope.`,
      });
    }
  }

  return violations;
}

function collectSourceFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.turbo' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(?:ts|mts|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

export function validateRepoV5Invariants(repoRoot: string): V5Violation[] {
  const packagesDir = path.join(repoRoot, 'packages');
  const files: string[] = [];
  collectSourceFiles(packagesDir, files);

  const violations: V5Violation[] = [];
  for (const abs of files) {
    const rel = path.relative(repoRoot, abs).replaceAll('\\', '/');
    const isPortable = PORTABLE_DIRS.some((dir) => rel.startsWith(`${dir}/`));
    const content = readFileSync(abs, 'utf8');
    violations.push(
      ...checkV5InvariantsInSource(rel, content, { checkPortableNodeImport: isPortable })
    );
  }
  return violations;
}

function main(): void {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const violations = validateRepoV5Invariants(repoRoot);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`[${v.rule}] ${v.file}: ${v.detail}`);
    }
    process.exit(1);
  }
  console.log('v5 invariants OK (0 @deprecated, 0 no-deprecated disables, 0 unauthorized Symbol.for, L1 portable purity verified).');
}

const isEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main();
}
