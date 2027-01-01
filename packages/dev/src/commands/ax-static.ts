import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { AX_COMMANDS } from './ax-catalog.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isCliError, loadAxTarget, loadCoreAx, resolveDefaultEntry, workspaceAnchor, type CoreAx } from './ax-target.js';
import { isRecord } from '../utils/guards.js';

const EMITTED_SCHEMAS = [
  'nextrush.cli.v1',
  'nextrush.error.v1',
  'nextrush.project.v1',
  'nextrush.model.v1',
  'nextrush.explain.v1',
  'nextrush.capability.v1',
  'nextrush.trace.v1',
  'nextrush.batch.v1',
  'nextrush.doctor.v1',
  'nextrush.doctor.v2',
  'nextrush.diff.v1',
  'nextrush.model-diff.v1',
  'nextrush.matrix.v1',
  'nextrush.receipt.v1',
  'nextrush.benchmark.v1',
  'nextrush.benchmark-diff.v1',
  'nextrush.benchmark-matrix.v1',
  'nextrush.compiler-report.v1',
  'nextrush.agent-report.v2',
] as const;

interface Capability {
  readonly id: string;
  readonly [key: string]: unknown;
}

function isCapability(value: unknown): value is Capability {
  return isRecord(value) && typeof value.id === 'string';
}

function capabilitiesOf(ax: CoreAx): Capability[] {
  return Array.isArray(ax.CAPABILITIES) ? ax.CAPABILITIES.filter(isCapability) : [];
}

function routesOf(report: unknown): { readonly method: string; readonly path: string }[] {
  if (!isRecord(report) || !Array.isArray(report.routes)) return [];
  return report.routes.filter(
    (route: unknown): route is { method: string; path: string } =>
      isRecord(route) && typeof route.method === 'string' && typeof route.path === 'string',
  );
}

async function coreOrFail(command: string, cwd: string): Promise<CoreAx | AxOutcome> {
  const ax = await loadCoreAx(workspaceAnchor(cwd));
  if (isCliError(ax)) return fail(command, ax);
  return ax;
}

function isOutcome(value: CoreAx | AxOutcome): value is AxOutcome {
  return 'envelope' in value;
}

interface DoctorDiagnosticDoc {
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly summary: string;
  readonly fix: string;
}

const DOCTOR_DIAGNOSTIC_DOCS: readonly DoctorDiagnosticDoc[] = [
  {
    code: 'ERROR_HANDLER_AFTER_ROUTES',
    severity: 'warning',
    summary: 'errorHandler middleware was registered after routes or route mounts, so errors from earlier routes bypass it.',
    fix: 'Register app.use(errorHandler()) before calling app.route(...) or defining routes.',
  },
  {
    code: 'NR_AX_OPAQUE_MIDDLEWARE',
    severity: 'info',
    summary: 'One or more middleware functions lack MIDDLEWARE_META or MIDDLEWARE_NAME_KEY, reducing trace and model attribution clarity.',
    fix: 'Attach MIDDLEWARE_META or MIDDLEWARE_NAME_KEY (or use a named function) on custom middleware.',
  },
  {
    code: 'NR_AX_PROVIDER_ERROR',
    severity: 'warning',
    summary: 'A [DOCTOR_PROVIDER]() hook threw an error while doctor() collected diagnostics.',
    fix: 'Fix the throwing [DOCTOR_PROVIDER]() implementation so it returns valid DoctorCheck entries.',
  },
  {
    code: 'NR_DI_SCOPE_BUBBLED',
    severity: 'warning',
    summary: 'A singleton provider depends on a request-scoped or transient provider, causing its effective scope to bubble.',
    fix: 'Align the provider scope to match its dependency or change the dependency scope to singleton.',
  },
  {
    code: 'NR_CHECK_SCOPE_BUBBLED',
    severity: 'warning',
    summary: 'DI container detected a singleton provider whose effective scope bubbled due to a narrower dependency.',
    fix: 'Align the provider scope to match its dependency or make the dependency singleton.',
  },
  {
    code: 'NR_CHECK_UNUSED_PROVIDER',
    severity: 'info',
    summary: 'A provider registered in the DI container is never injected by any controller or provider.',
    fix: 'Remove the unused provider or inject it where needed.',
  },
  {
    code: 'NR_CHECK_FULL_PLAN_FALLBACK',
    severity: 'info',
    summary: 'A route fell back to full-container DI resolution instead of a compiled fast plan.',
    fix: 'Use explicit @Inject() metadata and static provider bindings so the container can compile a fast plan.',
  },
  {
    code: 'NR_CHECK_UNWIRED_LIFECYCLE',
    severity: 'warning',
    summary: 'One or more providers declare lifecycle hooks (onInit/onShutdown) without application lifecycle wiring.',
    fix: 'Await app.ready() / registerModuleAsync() and call app.close() or registration.shutdown() so lifecycle hooks execute.',
  },
  {
    code: 'NR_DI_EMPTY',
    severity: 'warning',
    summary: 'DI container has zero registered providers.',
    fix: 'Register at least one provider via container.register(...) or @Module({ providers: [...] }).',
  },
  {
    code: 'NR_RTR_EMPTY',
    severity: 'warning',
    summary: 'Router has zero registered routes.',
    fix: 'Register at least one route with router.get(...) or router.mount(...).',
  },
  {
    code: 'NR_RTR_SHADOWED_ROUTE',
    severity: 'warning',
    summary: 'A wildcard route was registered before a narrower route sharing the same prefix.',
    fix: 'Register static and parameterized routes before broad wildcard routes for clarity and predictable review.',
  },
  {
    code: 'NR_RTR_DUPLICATE_ROUTE',
    severity: 'warning',
    summary: 'Multiple routes share the same method and normalized path pattern.',
    fix: 'Remove or rename the duplicate route registration.',
  },
  {
    code: 'NR_RTR_OPAQUE_MIDDLEWARE',
    severity: 'info',
    summary: 'One or more router-level middleware functions lack MIDDLEWARE_META.',
    fix: 'Attach MIDDLEWARE_META or MIDDLEWARE_NAME_KEY to custom router middleware.',
  },
  {
    code: 'NR_SEC_MISSING_ERROR_HANDLER',
    severity: 'error',
    summary: 'A production application has no registered errorHandler() middleware.',
    fix: 'Register app.use(errorHandler()) as the outermost middleware before routes.',
  },
  {
    code: 'NR_SEC_UNAUTHENTICATED_MUTATION',
    severity: 'warning',
    summary: 'A mutating route (POST/PUT/PATCH/DELETE) has no stage that enforces ENFORCES_AUTHN.',
    fix: "Attach tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN), or declare { authPolicy: 'public' } / { authPolicy: 'webhook-hmac' } when the route intentionally opts out.",
  },
  {
    code: 'NR_SEC_UNAUTHORIZED_MUTATION',
    severity: 'warning',
    summary: 'A mutating route enforces authentication but no stage enforces ENFORCES_AUTHZ while the active security profile expects authorization.',
    fix: "Attach authorization middleware via tagStageEffects(authzMiddleware, StageEffects.ENFORCES_AUTHZ), or change authPolicy to 'authenticated' if only authentication is required.",
  },
  {
    code: 'NR_SEC_BODY_BEFORE_AUTH',
    severity: 'warning',
    summary: 'A route reads the request body (READS_BODY) before an ENFORCES_AUTHN or RATE_LIMITS gate runs.',
    fix: 'Move tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN) or tagStageEffects(rateLimiter, StageEffects.RATE_LIMITS) before the body-reading middleware.',
  },
  {
    code: 'NR_SEC_UNVALIDATED_BODY',
    severity: 'warning',
    summary: 'A route reads the request body (READS_BODY) without VALIDATES_INPUT validation.',
    fix: 'Add validate({ body: schema }) or tagStageEffects(validator, StageEffects.VALIDATES_INPUT) after the body reader.',
  },
  {
    code: 'NR_SEC_OPAQUE_GUARD',
    severity: 'warning',
    summary: 'A route has opaque, untagged GUARD/ONION/BEFORE stages whose security effects cannot be verified statically.',
    fix: 'Tag opaque stages with tagStageEffects(fn, StageEffects.<EFFECT>) so security policy can verify them.',
  },
];

function collectArtifactCandidates(fileName: string, cwd: string): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (p: string): void => {
    const abs = resolve(p);
    if (!seen.has(abs)) {
      seen.add(abs);
      candidates.push(abs);
    }
  };
  let dir = resolve(cwd);
  for (;;) {
    add(join(dir, 'node_modules', 'nextrush', fileName));
    add(join(dir, 'packages', 'nextrush', fileName));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  let pkgDir = moduleDir;
  for (let i = 0; i < 6; i++) {
    add(join(pkgDir, 'node_modules', 'nextrush', fileName));
    add(join(pkgDir, 'packages', 'nextrush', fileName));
    const parent = dirname(pkgDir);
    if (parent === pkgDir) break;
    pkgDir = parent;
  }
  return candidates;
}

function lookupOfflineErrorCode(id: string, cwd: string): Record<string, unknown> | undefined {
  const upper = id.toUpperCase();
  const candidates = collectArtifactCandidates('errors.json', cwd);
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        entries?: readonly Record<string, unknown>[];
        errors?: readonly Record<string, unknown>[];
      };
      const list = parsed.entries ?? parsed.errors;
      const match = list?.find(
        (e) => typeof e.code === 'string' && e.code.toUpperCase() === upper,
      );
      if (match !== undefined) return { kind: 'error', source: file, ...match };
    } catch {
      continue;
    }
  }
  const diag = DOCTOR_DIAGNOSTIC_DOCS.find((d) => d.code.toUpperCase() === upper);
  if (diag !== undefined) {
    return { kind: 'diagnostic', ...diag };
  }
  return undefined;
}

function lookupOfflineLlmsTopic(topic: string, cwd: string): Record<string, unknown> | undefined {
  const candidates = collectArtifactCandidates('llms.txt', cwd);
  const needle = topic.toLowerCase();
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const lines = readFileSync(file, 'utf8').split('\n');
      const hits = lines.filter((l) => l.toLowerCase().includes(needle)).slice(0, 20);
      if (hits.length > 0) return { kind: 'topic', topic, source: file, matches: hits };
    } catch {
      continue;
    }
  }
  return undefined;
}

export async function runDocs(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const ax = await coreOrFail('docs', cwd);
  if (isOutcome(ax)) return ax;

  const capabilities = capabilitiesOf(ax);
  const id = args.rawPositionals[0] ?? args.positionals[0];
  if (id === undefined) {
    return succeed('docs', { capabilities: capabilities.map((c) => c.id) });
  }
  const found = capabilities.find((c) => c.id === id);
  if (found !== undefined) return succeed('docs', found);

  const errEntry = lookupOfflineErrorCode(id, cwd);
  if (errEntry !== undefined) return succeed('docs', errEntry);

  const topicEntry = lookupOfflineLlmsTopic(id, cwd);
  if (topicEntry !== undefined) return succeed('docs', topicEntry);

  const error: CliErrorEnvelope = cliError('NR_CAPABILITY_NOT_FOUND', `No capability, error code, or topic named "${id}"`, {
    status: 404,
    fix: 'Run: nextrush docs (no id) to list capability ids, or pass an NR_* error/diagnostic code.',
  });
  return fail('docs', error);
}

export function runSchema(): AxOutcome {
  return succeed('schema', { schemas: [...EMITTED_SCHEMAS] });
}

export async function runSearch(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const query = args.positionals[0] ?? args.path ?? args.method;
  if (query === undefined) {
    return fail(
      'search',
      cliError('CLI_USAGE', 'search needs a query', { status: 400, fix: 'Run: nextrush search health' }),
    );
  }
  const ax = await coreOrFail('search', cwd);
  if (isOutcome(ax)) return ax;

  const needle = query.toLowerCase();
  const matches: Record<string, unknown>[] = capabilitiesOf(ax)
    .filter((c) => {
      const desc = typeof c.description === 'string' ? c.description.toLowerCase() : '';
      return c.id.toLowerCase().includes(needle) || desc.includes(needle);
    })
    .map((c) => ({ kind: 'capability', id: c.id }));

  const defaultEntry = resolveDefaultEntry(cwd);
  const explicit = args.entry !== undefined;
  const searchRoutes = explicit || existsSync(resolve(cwd, defaultEntry));
  const warnings: string[] = [];
  let routesSearched = false;
  if (searchRoutes) {
    const target = await loadAxTarget(args.entry ?? defaultEntry, cwd);
    if (isCliError(target)) {
      if (explicit) return fail('search', target);
      warnings.push(`Skipped route search for default entry "${defaultEntry}": ${target.message}`);
    } else {
      routesSearched = true;
      try {
        for (const route of routesOf(target.ax.tree(target.app))) {
          if (`${route.method} ${route.path}`.toLowerCase().includes(needle)) {
            matches.push({ kind: 'route', method: route.method, path: route.path });
          }
        }
      } finally {
        await target.dispose();
      }
    }
  }

  return succeed('search', {
    query,
    routesSearched,
    matches,
    ...(warnings.length > 0 ? { warnings } : {}),
  });
}

export function runAgentInit(args: AxArgs, cwd: string): AxOutcome {
  const entry = args.entry ?? resolveDefaultEntry(cwd);
  if (args.entry !== undefined) {
    if (args.entry.includes('\0') || args.entry.trim().length === 0) {
      return fail(
        'agent-init',
        cliError('CLI_USAGE', 'Invalid --entry path', {
          status: 400,
          fix: 'Pass a relative path inside the project directory (for example, --entry src/app.ts).',
        }),
      );
    }
    const resolvedCwd = resolve(cwd);
    const resolvedEntry = resolve(resolvedCwd, args.entry);
    const rel = resolvedEntry === resolvedCwd ? '' : resolvedEntry.startsWith(`${resolvedCwd}/`) || resolvedEntry.startsWith(`${resolvedCwd}\\`) ? resolvedEntry.slice(resolvedCwd.length + 1) : undefined;
    if (rel === undefined || rel.length === 0) {
      return fail(
        'agent-init',
        cliError('CLI_USAGE', `Entry path escapes project directory: ${args.entry}`, {
          status: 400,
          fix: 'Pass a relative path inside the project directory (for example, --entry src/app.ts).',
        }),
      );
    }
  }
  return succeed('agent-init', {
    entry,
    commands: [...AX_COMMANDS],
    workflow: [
      'nextrush tree',
      'nextrush request /path',
      'nextrush batch steps.json',
      'nextrush check --base HEAD',
    ],
    conventions: [
      'Every command prints nextrush.cli.v1 JSON; pass --plain for human text.',
      'Gate commands (diff, check) refuse with nextrush.error.v1 and exit 1.',
      'Diagnostic commands (doctor, batch, inspect --strict) report in data and exit 1 when unhealthy.',
    ],
  });
}
