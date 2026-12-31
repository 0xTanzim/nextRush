import { NextRushError } from '@nextrush/errors';
import { HTTP_METHODS } from '@nextrush/http-codec/http';
import {
  collectCollapsedDuplicatePaths,
  normalizeAxExplainPath,
} from '@nextrush/http-codec/text';
import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type {
  DoctorCheck,
  DoctorReport,
  MiddlewareIdentity,
  RouteExplainReport,
  SecurityProfile,
} from '@nextrush/types';
import { matchesPathPrefix } from './explain-pattern';
import { matchExplainPattern } from './explain-pattern';
import type { ApplicationModel } from './types';
import type { Application, ApplicationMountRecord } from '@nextrush/core';
import {
  buildApplicationModel,
  buildApplicationModelInternal,
  extractRoutesFromRouter,
  type ApplicationModelBuildResult,
} from './model';
import { analyzeSecurityPolicy } from './security-analyzer';
import { canonicalJson } from './semantic-projection';

export interface FilterOptions {
  readonly method?: string;
  readonly prefix?: string;
}

export type InspectSection = 'routes' | 'mounts' | 'middleware' | 'extensions' | 'checks' | 'di';

export interface InspectOptions extends FilterOptions {
  readonly include?: readonly InspectSection[];
  readonly summaryOnly?: boolean;
  readonly opaqueOnly?: boolean;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface InspectSummary {
  readonly routeCount: number;
  readonly mountCount: number;
  readonly middlewareCount: number;
  readonly opaqueMiddlewareCount: number;
  readonly methodCounts: Readonly<Record<string, number>>;
}

export interface FilteredInspection {
  readonly schema: 'nextrush.model.v1';
  readonly environment: string;
  readonly ready: boolean;
  readonly hashes: ApplicationModel['hashes'];
  readonly routes?: ApplicationModel['routes'];
  readonly mounts?: ApplicationModel['mounts'];
  readonly middleware?: ApplicationModel['middleware'];
  readonly extensions?: ApplicationModel['extensions'];
  readonly extensionSnapshots?: ApplicationModel['extensionSnapshots'];
  readonly di?: ApplicationModel['di'];
  readonly checks?: ApplicationModel['checks'];
  readonly summary?: InspectSummary;
  readonly nextCursor?: string;
  readonly missingProviders: ApplicationModel['missingProviders'];
  readonly omitted: readonly string[];
}

export interface TreeReport {
  readonly hashes: ApplicationModel['hashes'];
  readonly mounts: ApplicationModel['mounts'];
  readonly routes: readonly { readonly method: string; readonly path: string; readonly mountPrefix?: string }[];
  readonly omitted: readonly string[];
}

export interface MiddlewareReport {
  readonly middleware: readonly MiddlewareIdentity[];
  readonly omitted: readonly string[];
}

export interface ContextOptions extends InspectOptions {
  readonly maxRoutes?: number;
  readonly route?: string;
  readonly module?: string;
  readonly errorCode?: string;
  readonly pkg?: string;
  readonly maxTokens?: number;
}

export interface AgentContextReport {
  readonly schema: 'nextrush.model.v1';
  readonly environment: string;
  readonly ready: boolean;
  readonly hashes: ApplicationModel['hashes'];
  readonly routes: ApplicationModel['routes'];
  readonly middleware: readonly MiddlewareIdentity[];
  readonly checks: readonly DoctorCheck[];
  readonly omitted: readonly string[];
}

function filterRoutes(
  routes: ApplicationModel['routes'],
  opts?: FilterOptions,
): { routes: ApplicationModel['routes']; omitted: string[] } {
  const omitted: string[] = [];
  let out = routes;
  if (opts?.method) {
    const targetMethod = opts.method.toUpperCase();
    const next = out.filter((r) => r.method === targetMethod || r.method === '*');
    if (next.length < out.length) omitted.push(`routes:method!=${targetMethod}`);
    out = next;
  }
  const prefix = opts?.prefix;
  if (prefix !== undefined && prefix.length > 0) {
    const next = out.filter((r) => matchesPathPrefix(r.path, prefix));
    if (next.length < out.length) omitted.push(`routes:prefix!=${prefix}`);
    out = next;
  }
  return { routes: out, omitted };
}

export function tree(app: Application, opts?: FilterOptions): TreeReport {
  const model = buildApplicationModel(app);
  const filtered = filterRoutes(model.routes, opts);
  return {
    hashes: model.hashes,
    mounts: model.mounts,
    routes: filtered.routes.map((r) => ({
      method: r.method,
      path: r.path,
      ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
    })),
    omitted: filtered.omitted,
  };
}

const ALL_SECTIONS: readonly InspectSection[] = ['routes', 'mounts', 'middleware', 'extensions', 'checks', 'di'];

export function inspect(app: Application, opts?: InspectOptions): FilteredInspection {
  const model = buildApplicationModel(app);
  if (opts?.summaryOnly === true) {
    const methodCounts: Record<string, number> = {};
    for (const r of model.routes) {
      methodCounts[r.method] = (methodCounts[r.method] ?? 0) + 1;
    }
    // capability-exempt: MiddlewareIdentity KnowledgeState, not runtime identity
    const opaqueMiddlewareCount = model.middleware.filter((m) => m.state === 'unknown').length;
    return {
      schema: 'nextrush.model.v1',
      environment: model.environment,
      ready: model.ready,
      hashes: model.hashes,
      summary: {
        routeCount: model.routes.length,
        mountCount: model.mounts.length,
        middlewareCount: model.middleware.length,
        opaqueMiddlewareCount,
        methodCounts,
      },
      missingProviders: model.missingProviders,
      omitted: [...ALL_SECTIONS],
    };
  }

  const includeSet = new Set<InspectSection>(opts?.include ?? ALL_SECTIONS);
  const omitted: string[] = [];
  for (const sec of ALL_SECTIONS) {
    if (!includeSet.has(sec)) omitted.push(sec);
  }
  const filtered = includeSet.has('routes')
    ? filterRoutes(model.routes, opts)
    : { routes: [], omitted: [] };
  omitted.push(...filtered.omitted);

  let routes = filtered.routes;
  let nextCursor: string | undefined;
  if (includeSet.has('routes') && opts?.limit !== undefined && opts.limit > 0) {
    const start = opts.cursor !== undefined ? Number.parseInt(opts.cursor, 10) : 0;
    const offset = Number.isFinite(start) && start >= 0 ? start : 0;
    const slice = routes.slice(offset, offset + opts.limit);
    if (offset + opts.limit < routes.length) {
      nextCursor = String(offset + opts.limit);
    }
    routes = slice;
  }

  const middlewareList =
    opts?.opaqueOnly === true
      ? // capability-exempt: MiddlewareIdentity KnowledgeState, not runtime identity
        model.middleware.filter((m) => m.state === 'unknown')
      : model.middleware;

  return {
    schema: 'nextrush.model.v1',
    environment: model.environment,
    ready: model.ready,
    hashes: model.hashes,
    ...(includeSet.has('routes') ? { routes } : {}),
    ...(includeSet.has('mounts') ? { mounts: model.mounts } : {}),
    ...(includeSet.has('middleware') ? { middleware: middlewareList } : {}),
    ...(includeSet.has('extensions') ? { extensions: model.extensions } : {}),
    ...(includeSet.has('extensions') && model.extensionSnapshots !== undefined
      ? { extensionSnapshots: model.extensionSnapshots }
      : {}),
    ...(includeSet.has('di') && model.di !== undefined ? { di: model.di } : {}),
    ...(includeSet.has('checks') ? { checks: model.checks } : {}),
    ...(nextCursor !== undefined ? { nextCursor } : {}),
    missingProviders: model.missingProviders,
    omitted,
  };
}

export function middleware(
  app: Application,
  opts?: { readonly category?: string; readonly state?: MiddlewareIdentity['state'] },
): MiddlewareReport {
  const model = buildApplicationModel(app);
  const omitted: string[] = [];
  let list = model.middleware;
  if (opts?.category) {
    const next = list.filter((m) => m.category === opts.category);
    if (next.length < list.length) omitted.push(`middleware:category!=${opts.category}`);
    list = next;
  }
  if (opts?.state) {
    const next = list.filter((m) => m.state === opts.state);
    if (next.length < list.length) omitted.push(`middleware:state!=${opts.state}`);
    list = next;
  }
  return { middleware: list, omitted };
}

export type DoctorFormat = 'flat' | 'grouped' | 'summary';

export interface DoctorCheckGroup {
  readonly code: string;
  readonly severity: DoctorCheck['severity'];
  readonly count: number;
  readonly rootCause: string;
  readonly sampleTargets: readonly string[];
  readonly fix: string;
}

export type DoctorFailOn = 'error' | 'new-warning' | 'warning';

export interface DoctorRatchetResult {
  readonly ok: boolean;
  readonly failOn: DoctorFailOn;
  readonly newErrors: number;
  readonly newWarnings: number;
  readonly existingWarnings: number;
  readonly resolved: number;
  readonly fingerprints: readonly string[];
}

export interface DoctorReportWithRatchet extends DoctorReport {
  readonly ratchet?: DoctorRatchetResult;
}

export interface GroupedDoctorReport {
  readonly schema: 'nextrush.doctor.v2';
  readonly status: DoctorReport['status'];
  readonly environment: string;
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly info: number;
    readonly groups: number;
  };
  readonly truncated: boolean;
  readonly groups: readonly DoctorCheckGroup[];
  readonly ratchet?: DoctorRatchetResult;
}

export interface DoctorOptions {
  readonly profile?: SecurityProfile;
  readonly strict?: boolean;
  readonly format?: DoctorFormat;
  readonly scope?: string;
  readonly code?: readonly string[];
  readonly severity?: readonly DoctorCheck['severity'][];
  readonly limit?: number;
  readonly maxBytes?: number;
  readonly baseline?: readonly string[] | DoctorReport | GroupedDoctorReport;
  readonly failOn?: DoctorFailOn;
}

const SEVERITY_ORDER: Readonly<Record<DoctorCheck['severity'], number>> = {
  error: 0,
  warning: 1,
  info: 2,
};

function normalizeRootCause(check: DoctorCheck): string {
  if (check.target.length === 0) return check.message;
  return check.message.replaceAll(check.target, '<route>');
}

export function doctorFingerprint(check: DoctorCheck): string {
  return `${check.code}|${check.target}|${normalizeRootCause(check)}`;
}

function extractBaselineFingerprints(
  baseline: NonNullable<DoctorOptions['baseline']>,
): { readonly exact: Set<string>; readonly grouped: Set<string> } {
  const exact = new Set<string>();
  const grouped = new Set<string>();
  if (Array.isArray(baseline)) {
    for (const fp of baseline as readonly string[]) exact.add(fp);
    return { exact, grouped };
  }
  const report = baseline as DoctorReport | GroupedDoctorReport;
  if (report.schema === 'nextrush.doctor.v2') {
    for (const g of report.groups) {
      grouped.add(`${g.code}|${g.rootCause}`);
    }
    return { exact, grouped };
  }
  for (const c of report.checks) {
    exact.add(doctorFingerprint(c));
  }
  return { exact, grouped };
}

function computeRatchet(
  checks: readonly DoctorCheck[],
  options: DoctorOptions,
  errors: number,
  warnings: number,
): DoctorRatchetResult {
  const failOn: DoctorFailOn = options.failOn ?? 'error';
  const fingerprints = checks.map((c) => doctorFingerprint(c));
  let newErrors = 0;
  let newWarnings = 0;
  let existingWarnings = 0;
  let resolved = 0;

  if (options.baseline !== undefined) {
    const { exact, grouped } = extractBaselineFingerprints(options.baseline);
    const currentSet = new Set(fingerprints);
    for (let i = 0; i < checks.length; i++) {
      const check = checks[i];
      const fp = fingerprints[i];
      if (check === undefined || fp === undefined) continue;
      const inBaseline =
        exact.has(fp) || grouped.has(`${check.code}|${normalizeRootCause(check)}`);
      if (check.severity === 'error') {
        if (!inBaseline) newErrors++;
      } else if (check.severity === 'warning') {
        if (inBaseline) existingWarnings++;
        else newWarnings++;
      }
    }
    for (const prev of exact) {
      if (!currentSet.has(prev)) resolved++;
    }
  } else {
    newErrors = errors;
    newWarnings = warnings;
  }

  let ok = true;
  if (failOn === 'error') {
    ok = errors === 0;
  } else if (failOn === 'new-warning') {
    ok = errors === 0 && newWarnings === 0;
  } else {
    ok = errors === 0 && warnings === 0;
  }

  return {
    ok,
    failOn,
    newErrors,
    newWarnings,
    existingWarnings,
    resolved,
    fingerprints,
  };
}

function groupDoctorChecks(checks: readonly DoctorCheck[]): DoctorCheckGroup[] {
  const buckets = new Map<
    string,
    {
      code: string;
      severity: DoctorCheck['severity'];
      rootCause: string;
      fix: string;
      count: number;
      sampleTargets: string[];
    }
  >();
  for (const check of checks) {
    const rootCause = normalizeRootCause(check);
    const key = `${check.severity}\u0000${check.code}\u0000${rootCause}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        code: check.code,
        severity: check.severity,
        rootCause,
        fix: check.fix,
        count: 0,
        sampleTargets: [],
      };
      buckets.set(key, bucket);
    }
    bucket.count++;
    if (bucket.sampleTargets.length < 5) {
      bucket.sampleTargets.push(check.target);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => {
    const sev = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sev !== 0) return sev;
    if (b.count !== a.count) return b.count - a.count;
    return a.code.localeCompare(b.code);
  });
}

function filterDoctorChecks(checks: readonly DoctorCheck[], options?: DoctorOptions): DoctorCheck[] {
  let out = [...checks];
  if (options?.scope !== undefined && options.scope.length > 0) {
    const scope = options.scope;
    out = out.filter((c) => c.target.startsWith(scope));
  }
  if (options?.code !== undefined && options.code.length > 0) {
    const codeSet = new Set(options.code);
    out = out.filter((c) => codeSet.has(c.code));
  }
  if (options?.severity !== undefined && options.severity.length > 0) {
    const sevSet = new Set(options.severity);
    out = out.filter((c) => sevSet.has(c.severity));
  }
  return out;
}

export function doctorFromBuildResult(
  built: ApplicationModelBuildResult,
  options: DoctorOptions & { readonly format: 'grouped' | 'summary' },
): GroupedDoctorReport;
export function doctorFromBuildResult(
  built: ApplicationModelBuildResult,
  options?: DoctorOptions,
): DoctorReportWithRatchet;
export function doctorFromBuildResult(
  built: ApplicationModelBuildResult,
  options?: DoctorOptions,
): DoctorReportWithRatchet | GroupedDoctorReport {
  const allChecks = [...built.model.checks];
  if (built.compiled !== undefined) {
    const securityChecks = analyzeSecurityPolicy(built.compiled, {
      ...(options?.profile !== undefined ? { profile: options.profile } : {}),
      ...(options?.strict !== undefined ? { strict: options.strict } : {}),
      hasErrorHandler: built.hasErrorHandler,
      existingChecks: allChecks,
    });
    allChecks.push(...securityChecks);
  }
  const checks = filterDoctorChecks(allChecks, options);
  const errors = checks.filter((c) => c.severity === 'error').length;
  const warnings = checks.filter((c) => c.severity === 'warning').length;
  const info = checks.filter((c) => c.severity === 'info').length;
  const status: DoctorReport['status'] = errors > 0 ? 'unhealthy' : warnings > 0 ? 'degraded' : 'healthy';
  const ratchet =
    options?.baseline !== undefined || options?.failOn !== undefined
      ? computeRatchet(checks, options, errors, warnings)
      : undefined;

  if (options?.format === 'grouped' || options?.format === 'summary') {
    const allGroups = groupDoctorChecks(checks);
    let groups = options.format === 'summary' ? [] : allGroups;
    let truncated = false;
    if (options.format !== 'summary' && options.limit !== undefined && options.limit >= 0 && groups.length > options.limit) {
      groups = groups.slice(0, options.limit);
      truncated = true;
    }
    const report: GroupedDoctorReport = {
      schema: 'nextrush.doctor.v2',
      status,
      environment: built.model.environment,
      summary: { errors, warnings, info, groups: allGroups.length },
      truncated,
      groups,
      ...(ratchet !== undefined ? { ratchet } : {}),
    };
    if (options.maxBytes !== undefined && options.maxBytes > 0 && groups.length > 0) {
      while (groups.length > 0 && JSON.stringify({ ...report, groups, truncated: true }).length > options.maxBytes) {
        groups = groups.slice(0, groups.length - 1);
        truncated = true;
      }
      return { ...report, groups, truncated };
    }
    return report;
  }

  return {
    schema: 'nextrush.doctor.v1',
    status,
    environment: built.model.environment,
    summary: { errors, warnings, info },
    checks,
    ...(ratchet !== undefined ? { ratchet } : {}),
  };
}

export function doctor(
  app: Application,
  options: DoctorOptions & { readonly format: 'grouped' | 'summary' },
): GroupedDoctorReport;
export function doctor(app: Application, options?: DoctorOptions): DoctorReportWithRatchet;
export function doctor(
  app: Application,
  options?: DoctorOptions,
): DoctorReport | GroupedDoctorReport {
  return doctorFromBuildResult(buildApplicationModelInternal(app), options);
}

interface LiveMatchResult {
  readonly routePattern?: string;
  readonly params?: Readonly<Record<string, string>>;
}

interface LiveMatchableRouter {
  match?: (method: string, path: string) => LiveMatchResult | null | undefined;
  matchesMountPrefix?: (path: string, prefix: string) => string | undefined;
}

import { joinPaths as joinMountPattern } from './model';

function stripMountPrefix(router: LiveMatchableRouter, path: string, prefix: string): string | undefined {
  if (!prefix || prefix === '/') return path;
  if (typeof router.matchesMountPrefix === 'function') {
    return router.matchesMountPrefix(path, prefix);
  }
  const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (path === cleanPrefix || path === `${cleanPrefix}/`) return '/';
  if (path.startsWith(`${cleanPrefix}/`)) return path.slice(cleanPrefix.length);
  return undefined;
}

interface LiveRouteHit {
  readonly method: string;
  readonly pattern: string;
  readonly mountPrefix?: string;
  readonly params: Record<string, string>;
  readonly observed: boolean;
  readonly routeEntry?: ApplicationModel['routes'][number];
}

function findRouteEntry(
  routes: readonly ApplicationModel['routes'][number][],
  method: string,
  pattern: string,
): ApplicationModel['routes'][number] | undefined {
  return routes.find((r) => (r.method === method || r.method === '*') && r.path === pattern);
}

function liveMatchApplication(
  app: Application,
  _model: ApplicationModel,
  method: string,
  path: string,
): { hit?: LiveRouteHit; anyLiveRouter: boolean } {
  const appAny = app as unknown as {
    router?: LiveMatchableRouter;
    [INSPECT_PROVIDER]?: () => { readonly mounts?: readonly ApplicationMountRecord[] };
  };
  let anyLiveRouter = false;

  const mounts = typeof appAny[INSPECT_PROVIDER] === 'function' ? appAny[INSPECT_PROVIDER]().mounts ?? [] : [];
  for (const mount of mounts) {
    const child = mount.router as unknown as LiveMatchableRouter | undefined;
    if (child && typeof child.match === 'function') {
      anyLiveRouter = true;
      const subPath = stripMountPrefix(child, path, mount.prefix);
      if (subPath !== undefined) {
        const res = child.match(method, subPath);
        if (res) {
          const pattern = joinMountPattern(mount.prefix, res.routePattern ?? subPath);
          const childRoutes = extractRoutesFromRouter(mount.router, mount.prefix).routes;
          const routeEntry = findRouteEntry(childRoutes, method, pattern);
          return {
            anyLiveRouter: true,
            hit: {
              method,
              pattern,
              mountPrefix: mount.prefix,
              params: res.params ? { ...res.params } : {},
              observed: true,
              ...(routeEntry !== undefined ? { routeEntry } : {}),
            },
          };
        }
      }
    } else {
      const childRoutes = extractRoutesFromRouter(mount.router, mount.prefix).routes;
      for (const r of childRoutes) {
        if (r.method !== method && r.method !== '*') continue;
        const params = matchExplainPattern(r.path, path);
        if (params !== null) {
          return {
            anyLiveRouter,
            hit: {
              method: r.method,
              pattern: r.path,
              mountPrefix: mount.prefix,
              params,
              observed: false,
              routeEntry: r,
            },
          };
        }
      }
    }
  }

  const rootRouter = appAny.router;
  if (rootRouter && typeof rootRouter.match === 'function') {
    anyLiveRouter = true;
    const res = rootRouter.match(method, path);
    if (res) {
      const pattern = res.routePattern ?? path;
      const rootRoutes = extractRoutesFromRouter(rootRouter).routes;
      const routeEntry = findRouteEntry(rootRoutes, method, pattern);
      return {
        anyLiveRouter: true,
        hit: {
          method,
          pattern,
          params: res.params ? { ...res.params } : {},
          observed: true,
          ...(routeEntry !== undefined ? { routeEntry } : {}),
        },
      };
    }
  } else if (rootRouter !== undefined) {
    const rootRoutes = extractRoutesFromRouter(rootRouter).routes;
    for (const r of rootRoutes) {
      if (r.method !== method && r.method !== '*') continue;
      const params = matchExplainPattern(r.path, path);
      if (params !== null) {
        return {
          anyLiveRouter,
          hit: {
            method: r.method,
            pattern: r.path,
            params,
            observed: false,
            routeEntry: r,
          },
        };
      }
    }
  }

  return { anyLiveRouter };
}

function topKCandidates(
  routes: ApplicationModel['routes'],
  upperMethod: string,
  path: string,
  k = 5,
): string[] {
  if (routes.length === 0 || k <= 0) return [];
  const targetSegs = path.split('/').filter(Boolean);
  const scored: { label: string; score: number }[] = [];
  for (const r of routes) {
    const routeSegs = r.path.split('/').filter(Boolean);
    let prefix = 0;
    const minLen = Math.min(targetSegs.length, routeSegs.length);
    while (prefix < minLen && targetSegs[prefix] === routeSegs[prefix]) prefix++;
    let shared = 0;
    for (const seg of targetSegs) {
      if (routeSegs.includes(seg)) shared++;
    }
    const methodBonus = r.method === upperMethod || r.method === '*' ? 3 : 0;
    const lenPenalty = Math.abs(targetSegs.length - routeSegs.length) * 0.25;
    const score = prefix * 4 + shared * 1.5 + methodBonus - lenPenalty;
    scored.push({ label: `${r.method} ${r.path}`, score });
  }
  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return scored.slice(0, k).map((item) => item.label);
}

export function explain(app: Application, method: string, rawPath: string): RouteExplainReport {
  if (typeof method !== 'string' || method.length === 0 || typeof rawPath !== 'string') {
    throw new NextRushError(
      'explain() requires separate non-empty `method` and `path` string arguments.',
      {
        code: 'AX_INVALID_INPUT',
        status: 400,
        fix: 'Call explain(app, "POST", "/api/subjects") with separate method and path strings.',
      },
    );
  }
  const upperMethod = method.toUpperCase();
  const path = normalizeAxExplainPath(rawPath);
  const model = buildApplicationModel(app);
  const candidates = topKCandidates(model.routes, upperMethod, path, 5);

  const live = liveMatchApplication(app, model, upperMethod, path);
  if (live.hit !== undefined) {
    const hit = live.hit;
    let reg = hit.routeEntry;
    if (reg === undefined) {
      let fallback: (typeof model.routes)[number] | undefined;
      for (const r of model.routes) {
        if ((r.method === upperMethod || r.method === '*') && r.path === hit.pattern) {
          if (r.mountPrefix === hit.mountPrefix) {
            reg = r;
            break;
          }
          fallback ??= r;
        }
      }
      reg ??= fallback;
    }
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: true,
      state: hit.observed ? 'observed' : (reg?.state ?? 'declared'),
      matchedRoute: {
        method: reg?.method ?? upperMethod,
        pattern: hit.pattern,
        ...(hit.mountPrefix !== undefined
          ? { mountPrefix: hit.mountPrefix }
          : reg?.mountPrefix !== undefined
            ? { mountPrefix: reg.mountPrefix }
            : {}),
        params: hit.params,
        ...(reg?.origin !== undefined ? { origin: reg.origin } : {}),
      },
      reason: 'MATCHED',
      candidates: [],
    };
  }

  const allowedMethods = HTTP_METHODS.filter(
    (m) => m !== upperMethod && liveMatchApplication(app, model, m, path).hit !== undefined,
  );
  if (allowedMethods.length > 0) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: live.anyLiveRouter ? 'observed' : 'declared',
      reason: 'METHOD_NOT_ALLOWED',
      allowedMethods,
      candidates,
      fix: `Use one of the allowed methods for ${path}: ${allowedMethods.join(', ')}.`,
    };
  }

  const toggledSlash = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
  const toggledMatched = liveMatchApplication(app, model, upperMethod, toggledSlash).hit !== undefined;
  if (toggledMatched) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: live.anyLiveRouter ? 'observed' : 'declared',
      reason: 'TRAILING_SLASH_MISMATCH',
      candidates,
      fix: `Route matches "${toggledSlash}" instead of "${path}".`,
    };
  }

  const lowerPath = path.toLowerCase();
  if (model.routes.some((r) => (r.method === upperMethod || r.method === '*') && matchExplainPattern(r.path.toLowerCase(), lowerPath) !== null)) {
    const routerOpts = (app as unknown as { router?: { readonly options?: { readonly caseSensitive?: boolean } } }).router?.options;
    const isCaseSensitive = routerOpts?.caseSensitive === true;
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'declared',
      reason: 'CASE_MISMATCH',
      candidates,
      fix: isCaseSensitive
        ? `Check path casing for "${path}"; route matching is case-sensitive.`
        : `Check path casing for "${path}"; a case-insensitive route exists with a different casing or normalization.`,
    };
  }

  const doublePrefixHit = findDoublePrefixRoute(model.routes, upperMethod, path);
  if (doublePrefixHit !== undefined) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'inferred',
      reason: 'DOUBLE_PREFIX_SUSPECT',
      candidates: [`${doublePrefixHit.method} ${doublePrefixHit.path}`],
      fix: `Remove the duplicated path prefix: route is registered as "${doublePrefixHit.path}" (mountPrefix "${doublePrefixHit.mountPrefix ?? ''}").`,
    };
  }

  const suffixMatches = model.routes.filter(
    (r) =>
      (r.method === upperMethod || r.method === '*') &&
      path !== '/' &&
      r.path.endsWith(path) &&
      r.path.length > path.length,
  );
  if (suffixMatches.length > 0 && suffixMatches[0]) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'inferred',
      reason: 'PREFIX_NOT_MOUNTED',
      candidates: suffixMatches.map((r) => `${r.method} ${r.path}`),
      fix: `Include the mount/router prefix: "${suffixMatches[0].path}".`,
    };
  }

  return {
    schema: 'nextrush.explain.v1',
    method: upperMethod,
    path,
    matched: false,
    state: 'declared',
    reason: 'NO_ROUTE',
    candidates,
    fix: `Register a handler for ${upperMethod} ${path} or verify the route prefix.`,
  };
}

function findDoublePrefixRoute(
  routes: ApplicationModel['routes'],
  upperMethod: string,
  path: string,
): ApplicationModel['routes'][number] | undefined {
  const candidateRoutes: ApplicationModel['routes'][number][] = [];
  for (const r of routes) {
    if (r.method !== upperMethod && r.method !== '*') continue;
    candidateRoutes.push(r);
    if (
      r.mountPrefix &&
      r.mountPrefix !== '/' &&
      (path === r.mountPrefix || path.startsWith(`${r.mountPrefix}/`))
    ) {
      const doubled = `${r.mountPrefix}${path}`;
      if (matchExplainPattern(r.path, doubled) !== null) {
        return r;
      }
    }
  }
  if (candidateRoutes.length === 0) return undefined;
  const byExactPath = new Map<string, ApplicationModel['routes'][number]>();
  for (const r of candidateRoutes) {
    if (!byExactPath.has(r.path)) byExactPath.set(r.path, r);
  }
  for (const collapsed of collectCollapsedDuplicatePaths(path)) {
    const exact = byExactPath.get(collapsed);
    if (exact !== undefined) return exact;
    for (const r of candidateRoutes) {
      if (matchExplainPattern(r.path, collapsed) !== null) return r;
    }
  }
  return undefined;
}

export function context(app: Application, opts?: ContextOptions): AgentContextReport {
  const model = buildApplicationModel(app);
  const filtered = filterRoutes(model.routes, opts);
  const omitted = [...filtered.omitted];
  let routes = filtered.routes;
  let mwList = model.middleware;
  let checkList = model.checks;

  if (opts?.route !== undefined && opts.route.length > 0) {
    const rawRoute = opts.route.trim();
    const parts = rawRoute.split(/\s+/);
    const filterMethod = parts.length === 2 ? parts[0]?.toUpperCase() : undefined;
    const filterPath = parts.length === 2 ? (parts[1] ?? rawRoute) : rawRoute;
    const next = routes.filter((r) => {
      const methodOk = filterMethod === undefined || r.method === filterMethod || r.method === '*';
      const pathOk = r.path === filterPath || r.path.includes(filterPath) || matchExplainPattern(r.path, filterPath) !== null;
      return methodOk && pathOk;
    });
    if (next.length < routes.length) omitted.push(`routes:route!=${rawRoute}`);
    routes = next;
  }

  if (opts?.module !== undefined && opts.module.length > 0) {
    const needle = opts.module.toLowerCase();
    const nextRoutes = routes.filter(
      (r) =>
        (r.mountPrefix?.toLowerCase().includes(needle) ?? false) ||
        r.path.toLowerCase().includes(needle) ||
        (r.origin?.file.toLowerCase().includes(needle) ?? false),
    );
    if (nextRoutes.length < routes.length) omitted.push(`routes:module!=${opts.module}`);
    routes = nextRoutes;
  }

  if (opts?.errorCode !== undefined && opts.errorCode.length > 0) {
    const codeNeedle = opts.errorCode.toUpperCase();
    const nextChecks = checkList.filter(
      (c) => c.code.toUpperCase() === codeNeedle || c.id.toUpperCase().includes(codeNeedle),
    );
    if (nextChecks.length < checkList.length) omitted.push(`checks:errorCode!=${opts.errorCode}`);
    checkList = nextChecks;
  }

  if (opts?.pkg !== undefined && opts.pkg.length > 0) {
    const pkgNeedle = opts.pkg.toLowerCase();
    const nextMw = mwList.filter(
      (m) =>
        m.name.toLowerCase().includes(pkgNeedle) ||
        (m.category?.toLowerCase().includes(pkgNeedle) ?? false) ||
        (m.origin?.file.toLowerCase().includes(pkgNeedle) ?? false),
    );
    if (nextMw.length < mwList.length) omitted.push(`middleware:pkg!=${opts.pkg}`);
    mwList = nextMw;
  }

  const maxRoutes = opts?.maxRoutes ?? 50;
  if (routes.length > maxRoutes) {
    omitted.push(`routes:truncated(${String(routes.length - maxRoutes)})`);
    routes = routes.slice(0, maxRoutes);
  }

  if (opts?.maxTokens !== undefined && opts.maxTokens > 0) {
    const budgetChars = Math.floor(opts.maxTokens) * 4;
    const baseEnvelopeLen = (
      r: typeof routes,
      m: typeof mwList,
      c: typeof checkList,
      o: readonly string[],
    ): number =>
      canonicalJson({
        schema: 'nextrush.model.v1',
        environment: model.environment,
        ready: model.ready,
        hashes: model.hashes,
        routes: r,
        middleware: m,
        checks: c,
        omitted: o,
      }).length;

    const fitByBudget = <T>(
      items: readonly T[],
      emptyLen: number,
      selfMarkerReserve: number,
      downstreamReserve: number,
    ): readonly T[] => {
      if (items.length === 0) return items;
      let running = emptyLen + downstreamReserve;
      let kept = 0;
      for (let i = 0; i < items.length; i++) {
        const next = running + canonicalJson(items[i]).length + (i > 0 ? 1 : 0);
        const needSelfMarker = i + 1 < items.length ? selfMarkerReserve : 0;
        if (next + needSelfMarker > budgetChars) break;
        running = next;
        kept = i + 1;
      }
      return kept === items.length ? items : items.slice(0, kept);
    };

    const fullLen = baseEnvelopeLen(routes, mwList, checkList, omitted);
    if (fullLen > budgetChars) {
      const markerReserve = 40;
      const downstreamAfterRoutes = (checkList.length > 0 ? markerReserve : 0) + (mwList.length > 0 ? markerReserve : 0);
      const keptRoutes = fitByBudget(routes, baseEnvelopeLen([], [], [], omitted), markerReserve, downstreamAfterRoutes);
      const droppedRoutes = routes.length - keptRoutes.length;
      routes = keptRoutes;
      if (droppedRoutes > 0) omitted.push(`routes:budget-truncated(${String(droppedRoutes)})`);

      const downstreamAfterChecks = mwList.length > 0 ? markerReserve : 0;
      const keptChecks = fitByBudget(checkList, baseEnvelopeLen(routes, [], [], omitted), markerReserve, downstreamAfterChecks);
      const droppedChecks = checkList.length - keptChecks.length;
      checkList = keptChecks;
      if (droppedChecks > 0) omitted.push(`checks:budget-truncated(${String(droppedChecks)})`);

      const keptMw = fitByBudget(mwList, baseEnvelopeLen(routes, [], checkList, omitted), markerReserve, 0);
      const droppedMw = mwList.length - keptMw.length;
      mwList = keptMw;
      if (droppedMw > 0) omitted.push(`middleware:budget-truncated(${String(droppedMw)})`);
    }
  }

  return {
    schema: 'nextrush.model.v1',
    environment: model.environment,
    ready: model.ready,
    hashes: model.hashes,
    routes,
    middleware: mwList,
    checks: checkList,
    omitted,
  };
}
