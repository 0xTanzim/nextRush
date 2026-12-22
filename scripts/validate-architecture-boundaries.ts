/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type ArchitectureRule =
  | 'types-purity'
  | 'no-unused-workspace-deps'
  | 'no-duplicate-helpers'
  | 'layer-direction'
  | 'no-workspace-cycles';

export interface ArchitectureViolation {
  readonly rule: ArchitectureRule;
  readonly file: string;
  readonly detail: string;
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.turbo',
  '.git',
  'coverage',
  '.next',
  'deploy-verification',
]);

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?)$/;

const TYPES_RUNTIME_EXPORT_RE =
  /^export\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/gm;
const TYPES_RUNTIME_CONST_FN_RE =
  /^export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function\b)/gm;

const TYPES_TOKEN_ALLOWLIST = new Set<string>([
  'HTTP_METHODS',
  'HttpStatus',
  'ContentType',
  'StageKind',
  'StageEffects',
  'STAGE_EFFECTS_ALL_MASK',
  'EFFECTS_FORBIDDEN_AFTER_HANDLER',
  'RouteCaps',
  'ROUTE_CAPS_ALL_MASK',
  'EXECUTION_TIERS',
  'UNMATCHED_ROUTE_ID',
  'DYNAMIC_OVERFLOW_ROUTE_ID',
  'CURRENT_IR_SCHEMA_VERSION',
  'IR_COMPILER_VERSION',
  'SET_TRUSTED_HEADERS',
  'RESOLVED_PROMISE',
  'TELEMETRY_CARRIER_KEY',
  'CLASS_OBSERVED_KEY',
  'MIDDLEWARE_NAME_KEY',
  'STREAM_OBSERVER_KEY',
  'RAW_ABORTED_KEY',
  'RAW_SIGNAL_KEY',
  'RAW_CLOSE_TARGET_KEY',
  'INGRESS_TIME_KEY',
  'MIDDLEWARE_META',
  'SECURITY_AUDIT',
  'BODY_READER',
  'APP_PIPELINE_SEGMENTS_KEY',
  'CONTEXT_COLD_SLOT_KEY',
  'CONTEXT_RESPONSE_HEADERS_KEY',
  'SNAPSHOT_RESPONSE_HEADERS_KEY',
  'AX_OVERRIDES_USED_KEY',
]);

const DUPLICATE_HELPER_NAMES = [
  'describeThrown',
  'toError',
  'escapeHtml',
  'hasControlChar',
  'hasCtlChar',
  'isForbiddenProtoKey',
  'isWildcardShadowing',
  'normalizeExplainPath',
  'serializeCookie',
] as const;

const DUPLICATE_HELPER_ALLOWLIST = new Set<string>([
  // Express-compat serializer intentionally diverges (signed-cookie API surface).
  'packages/interop/express-bridge/src/cookie-serialize.ts::serializeCookie',
  // Template compiler also escapes backtick for JS/template contexts.
  'packages/middleware/template/src/compiler.ts::escapeHtml',
]);

const LAYER_ADAPTER_DIRS = [
  'packages/adapters/bun/',
  'packages/adapters/deno/',
  'packages/adapters/edge/',
  'packages/adapters/node/',
  'packages/adapters/serverless/',
  'packages/adapters/nextjs/',
];

const LAYER_COREISH = [
  'packages/shared/',
  'packages/testing/',
  'packages/core/',
  'packages/router/',
  'packages/runtime/',
  'packages/stream/',
  'packages/di/',
  'packages/class/',
  'packages/cls/',
  'packages/errors/',
  'packages/ax/',
  'packages/middleware/',
  'packages/telemetry/',
  'packages/otel/',
  'packages/profiler/',
  'packages/observe/',
];

function isTestPath(relPath: string): boolean {
  return (
    relPath.includes('/__tests__/') ||
    relPath.startsWith('__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

function walkFiles(absDir: string, relBase: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(abs, rel, out);
      continue;
    }
    if (!SOURCE_EXT.test(entry.name)) continue;
    out.push(rel.replaceAll('\\', '/'));
  }
}

function findWorkspacePackages(repoRoot: string): Array<{ dir: string; name: string; pkg: Record<string, unknown> }> {
  const packagesRoot = path.join(repoRoot, 'packages');
  const dirs: string[] = [];
  walkPackageDirs(packagesRoot, 'packages', dirs);
  const out: Array<{ dir: string; name: string; pkg: Record<string, unknown> }> = [];
  for (const dir of dirs) {
    const pkgPath = path.join(repoRoot, dir, 'package.json');
    if (!existsSync(pkgPath)) continue;
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    const name = typeof pkg.name === 'string' ? pkg.name : dir;
    out.push({ dir, name, pkg });
  }
  return out;
}

function walkPackageDirs(absDir: string, relBase: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  const hasPkg = existsSync(path.join(absDir, 'package.json'));
  if (hasPkg && relBase !== 'packages') {
    out.push(relBase.replaceAll('\\', '/'));
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    walkPackageDirs(path.join(absDir, entry.name), `${relBase}/${entry.name}`, out);
  }
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

function collectImportSpecifiers(source: string): Set<string> {
  const specs = new Set<string>();
  const cleaned = stripComments(source);
  const re =
    /import\s+['"]([^'"]+)['"]|(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec) specs.add(spec);
  }
  return specs;
}

function packageImportsWorkspaceDep(
  repoRoot: string,
  pkgDir: string,
  depName: string,
  options: { readonly includeTests?: boolean } = {}
): boolean {
  const scanRoots =
    options.includeTests === true
      ? [
          { abs: path.join(repoRoot, pkgDir, 'src'), rel: `${pkgDir}/src` },
          { abs: path.join(repoRoot, pkgDir, 'bench'), rel: `${pkgDir}/bench` },
          { abs: path.join(repoRoot, pkgDir, 'scripts'), rel: `${pkgDir}/scripts` },
        ]
      : [{ abs: path.join(repoRoot, pkgDir, 'src'), rel: `${pkgDir}/src` }];

  for (const root of scanRoots) {
    if (!existsSync(root.abs)) continue;
    const files: string[] = [];
    walkFiles(root.abs, root.rel, files);
    for (const rel of files) {
      if (options.includeTests !== true && isTestPath(rel)) continue;
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      for (const spec of collectImportSpecifiers(content)) {
        if (spec === depName || spec.startsWith(`${depName}/`)) return true;
      }
    }
  }
  return false;
}

export function checkTypesPurity(repoRoot: string): ArchitectureViolation[] {
  const typesSrc = path.join(repoRoot, 'packages/types/src');
  if (!existsSync(typesSrc)) return [];
  const files: string[] = [];
  walkFiles(typesSrc, 'packages/types/src', files);
  const violations: ArchitectureViolation[] = [];
  for (const rel of files) {
    if (isTestPath(rel)) continue;
    const content = readFileSync(path.join(repoRoot, rel), 'utf8');
    for (const re of [TYPES_RUNTIME_EXPORT_RE, TYPES_RUNTIME_CONST_FN_RE]) {
      re.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = re.exec(content)) !== null) {
        const name = match[1]!;
        if (TYPES_TOKEN_ALLOWLIST.has(name)) continue;
        violations.push({
          rule: 'types-purity',
          file: rel,
          detail: `Runtime export "${name}" must move out of @nextrush/types (types + pure data tokens only)`,
        });
      }
    }
  }
  return violations;
}

export function checkUnusedWorkspaceDeps(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  for (const { dir, name, pkg } of findWorkspacePackages(repoRoot)) {
    if (dir.includes('/conformance/deploy-verification')) continue;
    const deps = {
      ...(pkg.dependencies as Record<string, string> | undefined),
      ...(pkg.peerDependencies as Record<string, string> | undefined),
    };
    for (const [depName, range] of Object.entries(deps)) {
      if (!String(range).includes('workspace:')) continue;
      if (!depName.startsWith('@nextrush/') && depName !== 'nextrush') continue;
      if (packageImportsWorkspaceDep(repoRoot, dir, depName)) continue;
      violations.push({
        rule: 'no-unused-workspace-deps',
        file: `${dir}/package.json`,
        detail: `${name} declares unused workspace dependency "${depName}" (0 non-test src imports)`,
      });
    }

    const devDeps = (pkg.devDependencies as Record<string, string> | undefined) ?? {};
    for (const [depName, range] of Object.entries(devDeps)) {
      if (!String(range).includes('workspace:')) continue;
      if (!depName.startsWith('@nextrush/') && depName !== 'nextrush') continue;
      if (packageImportsWorkspaceDep(repoRoot, dir, depName, { includeTests: true })) continue;
      violations.push({
        rule: 'no-unused-workspace-deps',
        file: `${dir}/package.json`,
        detail: `${name} declares unused workspace devDependency "${depName}" (0 src/test imports; inflates turbo ^build)`,
      });
    }
  }
  return violations;
}

function findHelperDefinitions(
  repoRoot: string,
  helperName: string
): string[] {
  const files: string[] = [];
  walkFiles(path.join(repoRoot, 'packages'), 'packages', files);
  const defRe = new RegExp(
    `(?:export\\s+)?(?:async\\s+)?function\\s+${helperName}\\s*\\(`
  );
  const hits: string[] = [];
  for (const rel of files) {
    if (isTestPath(rel)) continue;
    if (rel.includes('/dist/')) continue;
    const content = readFileSync(path.join(repoRoot, rel), 'utf8');
    if (defRe.test(content)) hits.push(rel);
  }
  return hits;
}

export function checkDuplicateHelpers(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  for (const name of DUPLICATE_HELPER_NAMES) {
    const defs = findHelperDefinitions(repoRoot, name).filter((file) => {
      return !DUPLICATE_HELPER_ALLOWLIST.has(`${file}::${name}`);
    });
    if (defs.length < 2) continue;
    violations.push({
      rule: 'no-duplicate-helpers',
      file: defs.join(', '),
      detail: `Helper "${name}" is defined in ${defs.length} packages; keep one owner under @nextrush/shared (or an explicit allowlisted variant)`,
    });
  }
  return violations;
}

function readWorkspaceDepNames(pkg: Record<string, unknown>): string[] {
  const deps = {
    ...(pkg.dependencies as Record<string, string> | undefined),
    ...(pkg.peerDependencies as Record<string, string> | undefined),
  };
  return Object.entries(deps)
    .filter(([, range]) => String(range).includes('workspace:'))
    .map(([name]) => name);
}

export function checkLayerDirection(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  const packages = findWorkspacePackages(repoRoot);
  const byName = new Map(packages.map((p) => [p.name, p]));

  const types = byName.get('@nextrush/types');
  if (types) {
    const ws = readWorkspaceDepNames(types.pkg);
    if (ws.length > 0) {
      violations.push({
        rule: 'layer-direction',
        file: `${types.dir}/package.json`,
        detail: `@nextrush/types must have 0 workspace deps; found: ${ws.join(', ')}`,
      });
    }
  }

  const shared = byName.get('@nextrush/shared');
  if (shared) {
    const ws = readWorkspaceDepNames(shared.pkg);
    const bad = ws.filter((d) => d !== '@nextrush/types');
    if (bad.length > 0) {
      violations.push({
        rule: 'layer-direction',
        file: `${shared.dir}/package.json`,
        detail: `@nextrush/shared may only depend on @nextrush/types; found: ${bad.join(', ')}`,
      });
    }
  }

  for (const pkg of packages) {
    const isCoreish = LAYER_COREISH.some(
      (prefix) => pkg.dir === prefix.slice(0, -1) || pkg.dir.startsWith(prefix)
    );
    if (!isCoreish) continue;
    const ws = readWorkspaceDepNames(pkg.pkg);
    for (const dep of ws) {
      const target = byName.get(dep);
      if (!target) continue;
      if (
        LAYER_ADAPTER_DIRS.some(
          (prefix) => target.dir === prefix.slice(0, -1) || target.dir.startsWith(prefix)
        )
      ) {
        violations.push({
          rule: 'layer-direction',
          file: `${pkg.dir}/package.json`,
          detail: `${pkg.name} (core/middleware layer) must not depend on adapter package ${dep}`,
        });
      }
    }
  }

  return violations;
}

export function checkWorkspaceCycles(repoRoot: string): ArchitectureViolation[] {
  const packages = findWorkspacePackages(repoRoot);
  const byName = new Map(packages.map((p) => [p.name, p]));
  const adj = new Map<string, string[]>();

  for (const p of packages) {
    const deps = new Set<string>();
    for (const field of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ] as const) {
      const block = p.pkg[field];
      if (block === null || typeof block !== 'object') continue;
      for (const name of Object.keys(block as Record<string, unknown>)) {
        if (byName.has(name)) deps.add(name);
      }
    }
    adj.set(p.name, [...deps]);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const violations: ArchitectureViolation[] = [];
  const reported = new Set<string>();

  const dfs = (node: string): void => {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      const cycle = start >= 0 ? [...stack.slice(start), node] : [node, node];
      const key = cycle.slice(0, -1).sort().join('>');
      if (!reported.has(key)) {
        reported.add(key);
        const pkg = byName.get(node);
        violations.push({
          rule: 'no-workspace-cycles',
          file: pkg !== undefined ? `${pkg.dir}/package.json` : 'packages/',
          detail: `Workspace dependency cycle (deps+devDeps+peers): ${cycle.join(' -> ')}`,
        });
      }
      return;
    }
    visiting.add(node);
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      dfs(next);
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };

  for (const name of adj.keys()) {
    dfs(name);
  }
  return violations;
}

export function validateArchitectureBoundaries(repoRoot: string): ArchitectureViolation[] {
  return [
    ...checkTypesPurity(repoRoot),
    ...checkUnusedWorkspaceDeps(repoRoot),
    ...checkDuplicateHelpers(repoRoot),
    ...checkLayerDirection(repoRoot),
    ...checkWorkspaceCycles(repoRoot),
  ];
}

function main(): void {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const violations = validateArchitectureBoundaries(repoRoot);
  if (violations.length === 0) {
    console.log(
      'architecture boundaries OK (types purity, unused deps, duplicates, layer direction, cycles).',
    );
    return;
  }
  for (const v of violations) {
    console.error(`[${v.rule}] ${v.file}: ${v.detail}`);
  }
  console.error(`\n${violations.length} architecture boundary violation(s).`);
  process.exit(1);
}

const isEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main();
}
