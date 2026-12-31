#!/usr/bin/env bun
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ERROR_CATALOG, type ErrorCatalogEntry } from '../packages/errors/src/catalog.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const USAGE = `Usage: bun scripts/generate-ax-artifacts.ts [--check] [-h|--help]

Generate or verify NextRush AX artifacts (agent manifests, agent-spec.json, errors.json, llms.txt, AGENTS.md, error docs, skill mirror).

Options:
  --check      Verify artifacts are up to date without writing files (exit 1 on drift)
  -h, --help   Show this help message and exit 0`;

export type AxCliAction =
  | { readonly kind: 'run'; readonly checkOnly: boolean }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly message: string };

export function parseAxArgs(argv: readonly string[]): AxCliAction {
  let checkOnly = false;
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') return { kind: 'help' };
    if (arg === '--check') {
      checkOnly = true;
      continue;
    }
    return { kind: 'error', message: `Unknown argument: ${arg}\n\n${USAGE}` };
  }
  return { kind: 'run', checkOnly };
}
const MANIFEST_FILE = 'agent-manifest.json';
const MANIFEST_SCHEMA = 'nextrush.package-manifest.v1';
const ERROR_CATALOG_SCHEMA = 'nextrush.error-catalog.v1';
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.next', 'coverage', 'out']);
const NEXTRUSH_DIR = join(REPO_ROOT, 'packages/nextrush');
const DOCS_ERRORS_DIR = join(REPO_ROOT, 'apps/website/content/docs/errors');
const DOCS_ROOT_META = join(REPO_ROOT, 'apps/website/content/docs/meta.json');
const SKILL_SOURCE = join(REPO_ROOT, 'skills/nextrush/SKILL.md');
const SKILL_MIRROR = join(REPO_ROOT, 'apps/website/public/.well-known/agent-skills/nextrush/SKILL.md');
const DOCS_BASE_URL = 'https://nextrush.dev/docs/errors';
const AGENT_SPEC_BASE = join(REPO_ROOT, 'apps/website/src/config/agent-spec.base.json');
const AGENT_SPEC_OUTPUT = join(REPO_ROOT, 'apps/website/src/generated/agent-spec.json');
const DOCS_FRONTMATTER_VERSION = '>=4.0';
const NEXTRUSH_PUBLISHED_FILES = ['errors.json', 'llms.txt', 'AGENTS.md'] as const;

const ENTRYPOINT_SUMMARY: Readonly<Record<string, string>> = {
  '.': 'Functional API: `createApp`, `createRouter`, middleware helpers, and HTTP error classes such as `NotFoundError`.',
  './node': 'Node.js server adapter helpers: `serve`, `listen`, and `createHandler` (re-exported from `@nextrush/adapter-node`).',
  './serve': 'Node.js server launcher subpath (`serve`, `listen`, `createHandler`).',
  './fetch': 'Web-standard Fetch API entrypoint: `toFetchHandler` and `DEFAULT_UNIVERSAL_TIMEOUT_MS` (re-exported from `@nextrush/runtime/web`).',
  './class': 'Class-based runtime: decorators, DI, modules, guards, and `registerModule`.',
  './cls': 'Ambient request context on AsyncLocalStorage: `createClsStore`, `clsMiddleware`, and `CLS_STORE`.',
  './config': 'Optional vendor-agnostic, layered, secret-safe configuration subpath (`defineConfig`, `loadConfig`, `env`, `parseEnvText`, `describeConfig`; re-exported from `@nextrush/config`). Not included in `.` bundles.',
  './auth': 'Optional identity, authentication, authority resolution, and authorization subpath (`createAuth`, `getAuth`, `authenticate`, `resolveAuthority`, `authorize`; re-exported from `@nextrush/auth`). Not included in `.` bundles.',
  './tenancy': 'Optional pre-auth multi-tenancy subpath (`defineTenancy`, `subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`, `okTenant`, `tenantNotFound`, `tenantDenied`, `createTenantResourcePool`, `getTenant`, `requireTenant`, `tenantKey`; re-exported from `@nextrush/tenancy`). Not included in `.` bundles.',
  './nextjs': 'Next.js route handler adapter (`handle`).',
  './ax': 'Agent-experience engine: `CAPABILITIES`, `buildApplicationModel`, introspection queries, and the `trace`, `batch`, and `withOverrides` helpers. Not included in `.` bundles.',
};

interface PackageJson {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly private?: boolean;
  readonly exports?: unknown;
  readonly files?: readonly string[];
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly engines?: Readonly<Record<string, string>>;
}

export interface AgentSpecPackage {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly source: string;
  readonly entrypoints: readonly string[];
}

export interface AgentSpecBase {
  readonly description: string;
  readonly homepage: string;
  readonly repository: string;
  readonly docsPaths: Readonly<Record<'base' | 'llm_txt' | 'llms_txt' | 'llms_full' | 'skills', string>>;
  readonly publicApi: Readonly<Record<string, readonly string[]>>;
  readonly constraints: readonly string[];
  readonly paradigms: readonly string[];
  readonly context_api: {
    readonly input: readonly string[];
    readonly output: readonly string[];
    readonly middleware: readonly string[];
  };
}

interface PlannedFile {
  readonly path: string;
  readonly content: string;
}

function readArtifactIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return undefined;
    throw err;
  }
}

function walkPackageJsons(dir: string, found: string[]): void {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walkPackageJsons(full, found);
    } else if (name === 'package.json') {
      found.push(full);
    }
  }
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sortedRecord(record: Readonly<Record<string, string>> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

function entrypointsOf(pkg: PackageJson): string[] {
  if (typeof pkg.exports !== 'object' || pkg.exports === null) return ['.'];
  return Object.keys(pkg.exports)
    .filter((key) => key !== './package.json')
    .sort();
}

function buildManifest(dir: string, pkg: PackageJson): string {
  return toJson({
    schema: MANIFEST_SCHEMA,
    name: pkg.name,
    version: pkg.version,
    description: pkg.description ?? '',
    source: relative(REPO_ROOT, dir),
    entrypoints: entrypointsOf(pkg),
    dependencies: sortedRecord(pkg.dependencies),
    peerDependencies: sortedRecord(pkg.peerDependencies),
    engines: sortedRecord(pkg.engines),
    docs: {
      readme: 'README.md',
      architecture: existsSync(join(dir, 'ARCHITECTURE.md')) ? 'ARCHITECTURE.md' : null,
    },
  });
}

export function withFilesEntries(raw: string, entries: readonly string[]): string {
  return entries.reduce((current, entry) => {
    const parsed = JSON.parse(current) as { files?: unknown };
    if (!Array.isArray(parsed.files) || parsed.files.includes(entry)) return current;
    return insertFilesEntry(current, entry);
  }, raw);
}

function insertFilesEntry(raw: string, entry: string): string {
  const opening = /"files"\s*:\s*\[/.exec(raw);
  if (opening === null) throw new Error('package.json has no "files" array to extend');
  const start = opening.index + opening[0].length;
  const end = raw.indexOf(']', start);
  const inner = raw.slice(start, end);
  const lastEntryEnd = start + inner.trimEnd().length;
  const updated = inner.includes('\n')
    ? `${raw.slice(0, lastEntryEnd)},\n${/\n([ \t]*)"/.exec(inner)?.[1] ?? '    '}"${entry}"${raw.slice(lastEntryEnd)}`
    : `${raw.slice(0, lastEntryEnd)}${inner.trim().length === 0 ? '' : ', '}"${entry}"${raw.slice(lastEntryEnd)}`;
  const parsed = JSON.parse(updated) as { files?: unknown };
  if (!Array.isArray(parsed.files) || !parsed.files.includes(entry)) {
    throw new Error(`failed to add ${entry} to package.json "files"`);
  }
  return updated;
}

function planPackageFiles(files: PlannedFile[]): AgentSpecPackage[] {
  const manifestPaths: string[] = [];
  walkPackageJsons(join(REPO_ROOT, 'packages'), manifestPaths);
  const publicPackages: AgentSpecPackage[] = [];

  for (const pkgPath of manifestPaths.sort()) {
    const raw = readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as PackageJson;
    if (pkg.private === true) continue;

    const dir = dirname(pkgPath);
    publicPackages.push({
      name: pkg.name,
      version: pkg.version,
      description: pkg.description ?? '',
      source: relative(REPO_ROOT, dir),
      entrypoints: entrypointsOf(pkg),
    });
    files.push({ path: join(dir, MANIFEST_FILE), content: buildManifest(dir, pkg) });

    const published = dir === NEXTRUSH_DIR ? [MANIFEST_FILE, ...NEXTRUSH_PUBLISHED_FILES] : [MANIFEST_FILE];
    const updatedPkg = withFilesEntries(raw, published);
    if (updatedPkg !== raw) files.push({ path: pkgPath, content: updatedPkg });
  }
  return publicPackages;
}

export function buildAgentSpec(input: {
  readonly base: AgentSpecBase;
  readonly packages: readonly AgentSpecPackage[];
  readonly nextrushVersion: string;
  readonly errorCount: number;
}): Record<string, unknown> {
  const { base } = input;
  const names = new Set(input.packages.map((pkg) => pkg.name));
  for (const curated of Object.keys(base.publicApi)) {
    if (!names.has(curated)) {
      throw new Error(`agent-spec.base.json publicApi lists ${curated}, which is not a public workspace package`);
    }
  }

  const docs = Object.fromEntries(
    Object.entries(base.docsPaths).map(([key, path]) => [key === 'base' ? 'base_url' : key, `${base.homepage}${path}`]),
  );

  return {
    name: 'nextrush',
    version: input.nextrushVersion,
    description: base.description,
    homepage: base.homepage,
    repository: base.repository,
    docs,
    errors: {
      schema: 'nextrush.error.v1',
      catalog: `${base.homepage}/docs/errors`,
      count: input.errorCount,
    },
    packages: [...input.packages]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((pkg) => {
        const curated = base.publicApi[pkg.name];
        return {
          name: pkg.name,
          version: pkg.version,
          responsibility: pkg.description,
          entrypoints: [...pkg.entrypoints],
          source_url: `${base.repository}/tree/main/${pkg.source}`,
          ...(curated === undefined ? {} : { public_api: [...curated] }),
        };
      }),
    constraints: [...base.constraints],
    paradigms: [...base.paradigms],
    context_api: base.context_api,
  };
}

function planAgentSpec(files: PlannedFile[], packages: readonly AgentSpecPackage[], nextrushVersion: string): void {
  const spec = buildAgentSpec({
    base: readJson<AgentSpecBase>(AGENT_SPEC_BASE),
    packages,
    nextrushVersion,
    errorCount: Object.keys(ERROR_CATALOG).length,
  });
  files.push({ path: AGENT_SPEC_OUTPUT, content: toJson(spec) });
}

function sortedCatalogEntries(): ErrorCatalogEntry[] {
  return Object.keys(ERROR_CATALOG)
    .sort()
    .map((code) => {
      const entry = ERROR_CATALOG[code];
      if (entry === undefined) throw new Error(`ERROR_CATALOG is missing entry ${code}`);
      return entry;
    });
}

export interface DeprecationMigration {
  readonly package: string;
  readonly symbol: string;
  readonly replacement: string;
  readonly note: string;
}

const DEPRECATION_MIGRATIONS: readonly DeprecationMigration[] = [
  {
    package: '@nextrush/adapter-deno',
    symbol: 'DenoAdapterOptions.cert',
    replacement: 'DenoAdapterOptions.tls.cert',
    note: 'Use tls: { cert, key } instead.',
  },
  {
    package: '@nextrush/adapter-deno',
    symbol: 'DenoAdapterOptions.key',
    replacement: 'DenoAdapterOptions.tls.key',
    note: 'Use tls: { cert, key } instead.',
  },
  {
    package: '@nextrush/adapter-edge',
    symbol: 'createHandler',
    replacement: 'createFetchHandler',
    note: 'Use createFetchHandler directly.',
  },
  {
    package: '@nextrush/helmet',
    symbol: 'HelmetMiddleware',
    replacement: 'Middleware (@nextrush/types)',
    note: 'Use Middleware from @nextrush/types instead.',
  },
  {
    package: '@nextrush/helmet',
    symbol: 'Middleware',
    replacement: 'Middleware (@nextrush/types)',
    note: 'Use Middleware from @nextrush/types instead.',
  },
  {
    package: '@nextrush/request-id',
    symbol: 'Middleware',
    replacement: 'Middleware (@nextrush/types)',
    note: 'Use Middleware from @nextrush/types instead.',
  },
  {
    package: '@nextrush/types',
    symbol: 'ServerAddress.hostname',
    replacement: 'ServerAddress.host',
    note: 'Use ServerAddress.host instead.',
  },
];

export function buildErrorsCatalog(entries: readonly ErrorCatalogEntry[]) {
  return {
    schema: ERROR_CATALOG_SCHEMA,
    count: entries.length,
    entries: entries.map(({ code, status, title, fix, docs }) => ({ code, status, title, fix, docs })),
    migrations: DEPRECATION_MIGRATIONS,
  };
}

function planErrorsJson(files: PlannedFile[], entries: readonly ErrorCatalogEntry[]): void {
  files.push({
    path: join(NEXTRUSH_DIR, 'errors.json'),
    content: toJson(buildErrorsCatalog(entries)),
  });
}

function entrypointList(pkg: PackageJson): string {
  return entrypointsOf(pkg)
    .map((entry) => {
      const specifier = entry === '.' ? 'nextrush' : `nextrush/${entry.slice(2)}`;
      return `- \`${specifier}\`: ${summaryOf(entry)}`;
    })
    .join('\n');
}

function planNextrushLlms(files: PlannedFile[], pkg: PackageJson): void {
  const content = `# nextrush

> TypeScript-first, multi-runtime backend framework built on Web standards. Version ${pkg.version}.

This file is generated by \`scripts/generate-ax-artifacts.ts\`. Regenerate it with \`pnpm artifacts:ax\`.

## Entry points

${entrypointList(pkg)}

## Errors

- \`errors.json\` lists every stable error code (${Object.keys(ERROR_CATALOG).length} entries) with \`status\`, \`title\`, \`fix\`, and \`docs\`.
- Each code has a page at \`${DOCS_BASE_URL}/<CODE>\`.
- Branch on \`code\`, not on \`message\`.

## Guides

- \`AGENTS.md\`: rules for coding agents working in this package.
- The NextRush agent skill: \`https://nextrush.dev/.well-known/agent-skills/nextrush/SKILL.md\`.
`;
  files.push({ path: join(NEXTRUSH_DIR, 'llms.txt'), content });
}

function summaryOf(entry: string): string {
  const summary = ENTRYPOINT_SUMMARY[entry];
  if (summary === undefined) {
    throw new Error(`No summary for nextrush export "${entry}". Add it to ENTRYPOINT_SUMMARY in scripts/generate-ax-artifacts.ts.`);
  }
  return summary;
}

function planNextrushAgents(files: PlannedFile[], pkg: PackageJson): void {
  const content = `# AGENTS.md

Guidance for coding agents using \`nextrush@${pkg.version}\`. Generated by \`scripts/generate-ax-artifacts.ts\`; regenerate with \`pnpm artifacts:ax\`.

## Imports

${entrypointList(pkg)}

Import only from the documented subpaths above. Do not deep-import \`dist/\` or \`src/\`.

## Errors

- Throw framework HTTP errors (\`NotFoundError\`, \`BadRequestError\`, and similar) instead of writing error responses by hand.
- Error responses use the \`nextrush.error.v1\` envelope: \`schema\`, \`error\`, \`code\`, \`message\`, \`status\`, and optional \`fix\`, \`docs\`, \`traceId\`.
- Production 5xx responses never expose internal messages or stacks.
- Look up codes in \`errors.json\` and report the \`fix\` text to the user.

## Introspection

- Use \`nextrush/ax\` for application models, route explanations, and doctor checks.
- Keep introspection out of production request paths. The \`.\` entry does not include AX code.

## Verification

- Run the project's \`build\`, \`test\`, and type-check scripts before reporting a change as done.
- Do not claim a route works until a request to it has returned the expected status.
`;
  files.push({ path: join(NEXTRUSH_DIR, 'AGENTS.md'), content });
}

function assertPlainText(value: string, label: string): void {
  if (/[{}<>]/.test(value)) {
    throw new Error(`${label} contains MDX-sensitive characters: ${value}`);
  }
}

function byStatusThenCode(entries: readonly ErrorCatalogEntry[]): ErrorCatalogEntry[] {
  return [...entries].sort((a, b) => a.status - b.status || a.code.localeCompare(b.code));
}

function statusTone(status: number): 'warning' | 'danger' {
  return status >= 500 ? 'danger' : 'warning';
}

export function errorPage(entry: ErrorCatalogEntry): string {
  assertPlainText(entry.fix, `${entry.code} fix`);
  assertPlainText(entry.title, `${entry.code} title`);
  const description = `HTTP ${entry.status} ${entry.title}. ${entry.fix}`;
  const tone = statusTone(entry.status);

  return `---
title: ${JSON.stringify(entry.code)}
type: reference
difficulty: beginner
time: 2 min
version: ${JSON.stringify(DOCS_FRONTMATTER_VERSION)}
runtimes: [node, bun, deno]
description: ${JSON.stringify(description)}
keywords: ${keywordList([entry.code, String(entry.status), entry.title])}
aliases: []
lifecycle: stable
---

<DocHero eyebrow="${entry.status} · ${entry.title}">

<div className="not-prose flex flex-wrap items-center gap-2.5">
  <span className="inline-flex items-center rounded-lg bg-[color-mix(in_srgb,var(--status-${tone})_16%,transparent)] px-3 py-1.5 font-mono text-base font-bold text-[var(--status-${tone}-text)]">${entry.status}</span>
  <span className="font-mono text-base font-bold text-[var(--text-primary)]">${entry.code}</span>
</div>

</DocHero>

[Error Reference index: ${entry.status < 500 ? 'client' : 'server'} errors](/docs/errors#${entry.status < 500 ? 'client-errors-4xx' : 'server-errors-5xx'})

## Fix

<div className="not-prose my-5 rounded-xl bg-[color-mix(in_srgb,var(--status-${tone})_6%,transparent)] px-4 py-3.5 ring-1 ring-[color-mix(in_srgb,var(--status-${tone})_25%,transparent)]">
  <p className="text-[var(--text-primary)]">${entry.fix}</p>
</div>

## Detect in code

\`\`\`ts
import { getErrorCatalogEntry } from '@nextrush/errors/catalog';

console.log(getErrorCatalogEntry('${entry.code}')?.fix);
\`\`\`

## Response shape

<CheckListCard tone="info" pill="Response envelope">
  <CheckItem tone="info">Responses carry the \`nextrush.error.v1\` envelope. Branch on \`code\`, not on \`message\`.</CheckItem>
</CheckListCard>

\`\`\`json
{
  "schema": "nextrush.error.v1",
  "code": ${JSON.stringify(entry.code)},
  "message": "<human-readable message>",
  "status": ${entry.status},
  "fix": ${JSON.stringify(entry.fix)},
  "docs": ${JSON.stringify(entry.docs)}
}
\`\`\`
`;
}

function keywordList(values: readonly string[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;
}

function errorClassSection(heading: string, entries: readonly ErrorCatalogEntry[]): string {
  const tone = statusTone(entries[0]?.status ?? 400);
  const rows = entries.map(
    (entry) =>
      `    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"><span className="inline-flex w-10 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--status-${tone})_16%,transparent)] px-1.5 py-0.5 font-mono text-xs font-bold text-[var(--status-${tone}-text)]">${entry.status}</span><a className="font-mono font-bold text-[var(--text-primary)]" href="/docs/errors/${entry.code}">${entry.code}</a><span className="text-sm text-[var(--text-secondary)]">${entry.title}</span></li>`,
  );
  return `## ${heading}

<div className="not-prose my-5 rounded-xl bg-[color-mix(in_srgb,var(--status-${tone})_6%,transparent)] px-4 py-3.5 ring-1 ring-[color-mix(in_srgb,var(--status-${tone})_25%,transparent)]">
  <span className="inline-flex items-center rounded-md bg-[color-mix(in_srgb,var(--status-${tone})_16%,transparent)] px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-[var(--status-${tone}-text)]">${entries.length} codes</span>
  <ul className="mt-3 list-none space-y-1.5 p-0">
${rows.join('\n')}
  </ul>
</div>`;
}

function errorsIndexPage(entries: readonly ErrorCatalogEntry[]): string {
  const ordered = byStatusThenCode(entries);
  const client = ordered.filter((entry) => entry.status >= 400 && entry.status < 500);
  const server = ordered.filter((entry) => entry.status >= 500);
  return `---
title: "Error Reference"
type: reference
difficulty: beginner
time: 5 min
version: ${JSON.stringify(DOCS_FRONTMATTER_VERSION)}
runtimes: [node, bun, deno]
description: "Stable NextRush error codes with status, title, and fix guidance."
keywords: ${keywordList(['error codes', 'error reference', 'status codes'])}
aliases: []
lifecycle: stable
---

<DocHero eyebrow="Branch on code, not on message">

Every NextRush error code is listed here. Responses carry the \`code\` field; branch on it, not on \`message\`.

</DocHero>

${errorClassSection('Client errors (4xx)', client)}

${errorClassSection('Server errors (5xx)', server)}
`;
}

function planErrorDocs(files: PlannedFile[], entries: readonly ErrorCatalogEntry[]): void {
  files.push({ path: join(DOCS_ERRORS_DIR, 'index.mdx'), content: errorsIndexPage(entries) });
  for (const entry of entries) {
    files.push({ path: join(DOCS_ERRORS_DIR, `${entry.code}.mdx`), content: errorPage(entry) });
  }
  files.push({
    path: join(DOCS_ERRORS_DIR, 'meta.json'),
    content: toJson({
      title: 'Error Reference',
      pages: ['index'],
    }),
  });
}

function planDocsRootNavigation(files: PlannedFile[]): void {
  const meta = readJson<{ pages: string[] }>(DOCS_ROOT_META);
  if (meta.pages.includes('errors')) return;
  const index = meta.pages.indexOf('reference');
  if (index === -1) throw new Error(`Cannot place "errors" in ${DOCS_ROOT_META}: no "reference" page entry`);
  const pages = [...meta.pages.slice(0, index + 1), 'errors', ...meta.pages.slice(index + 1)];
  files.push({ path: DOCS_ROOT_META, content: toJson({ ...meta, pages }) });
}

function planSkillMirror(files: PlannedFile[]): void {
  files.push({ path: SKILL_MIRROR, content: readFileSync(SKILL_SOURCE, 'utf8') });
}

function staleErrorDocs(expected: ReadonlySet<string>): string[] {
  if (!existsSync(DOCS_ERRORS_DIR)) return [];
  return readdirSync(DOCS_ERRORS_DIR)
    .filter((name) => name.endsWith('.mdx') && name !== 'index.mdx')
    .map((name) => join(DOCS_ERRORS_DIR, name))
    .filter((path) => !expected.has(path));
}

function plan(): { files: PlannedFile[]; stale: string[] } {
  const files: PlannedFile[] = [];
  const entries = sortedCatalogEntries();
  const nextrushPkg = readJson<PackageJson>(join(NEXTRUSH_DIR, 'package.json'));

  const publicPackages = planPackageFiles(files);
  planAgentSpec(files, publicPackages, nextrushPkg.version);
  planErrorsJson(files, entries);
  planNextrushLlms(files, nextrushPkg);
  planNextrushAgents(files, nextrushPkg);
  planErrorDocs(files, entries);
  planDocsRootNavigation(files);
  planSkillMirror(files);

  const expected = new Set(files.map((file) => file.path));
  return { files, stale: staleErrorDocs(expected) };
}

function diffs(files: readonly PlannedFile[]): string[] {
  return files
    .filter((file) => readArtifactIfExists(file.path) !== file.content)
    .map((file) => relative(REPO_ROOT, file.path));
}

function main(argv: readonly string[] = process.argv.slice(2)): void {
  const action = parseAxArgs(argv);
  if (action.kind === 'help') {
    console.log(USAGE);
    return;
  }
  if (action.kind === 'error') {
    console.error(action.message);
    process.exitCode = 1;
    return;
  }

  const { files, stale } = plan();
  const drift = [...diffs(files), ...stale.map((path) => `${relative(REPO_ROOT, path)} (stale)`)];

  if (action.checkOnly) {
    if (drift.length > 0) {
      console.error(`AX artifacts are out of date (${drift.length}):\n${drift.map((p) => `  - ${p}`).join('\n')}`);
      process.exitCode = 1;
      return;
    }
    console.log(`AX artifacts up to date (${files.length} files).`);
    return;
  }

  for (const file of files) {
    mkdirSync(dirname(file.path), { recursive: true });
    if (readArtifactIfExists(file.path) !== file.content) writeFileSync(file.path, file.content);
  }
  for (const path of stale) unlinkSync(path);
  console.log(`AX artifacts written (${files.length} files, ${stale.length} stale removed).`);
}

if (import.meta.main) {
  main();
}
