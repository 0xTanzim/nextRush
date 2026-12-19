import {
  HTTP_METHODS,
  INSPECT_PROVIDER,
  type ApplicationModel,
  type DoctorCheck,
  type DoctorReport,
  type MiddlewareIdentity,
  type RouteExplainReport,
  type SecurityProfile,
} from '@nextrush/types';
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
  readonly di?: ApplicationModel['di'];
  readonly checks?: ApplicationModel['checks'];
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
    const next = out.filter((r) => r.path.startsWith(prefix));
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
  const includeSet = new Set<InspectSection>(opts?.include ?? ALL_SECTIONS);
  const omitted: string[] = [];
  for (const sec of ALL_SECTIONS) {
    if (!includeSet.has(sec)) omitted.push(sec);
  }
  const filtered = includeSet.has('routes')
    ? filterRoutes(model.routes, opts)
    : { routes: [], omitted: [] };
  omitted.push(...filtered.omitted);

  return {
    schema: 'nextrush.model.v1',
    environment: model.environment,
    ready: model.ready,
    hashes: model.hashes,
    ...(includeSet.has('routes') ? { routes: filtered.routes } : {}),
    ...(includeSet.has('mounts') ? { mounts: model.mounts } : {}),
    ...(includeSet.has('middleware') ? { middleware: model.middleware } : {}),
    ...(includeSet.has('extensions') ? { extensions: model.extensions } : {}),
    ...(includeSet.has('di') && model.di !== undefined ? { di: model.di } : {}),
    ...(includeSet.has('checks') ? { checks: model.checks } : {}),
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

export interface DoctorOptions {
  readonly profile?: SecurityProfile;
  readonly strict?: boolean;
}

export function doctorFromBuildResult(
  built: ApplicationModelBuildResult,
  options?: DoctorOptions,
): DoctorReport {
  const checks = [...built.model.checks];
  if (built.compiled !== undefined) {
    const securityChecks = analyzeSecurityPolicy(built.compiled, {
      ...(options?.profile !== undefined ? { profile: options.profile } : {}),
      ...(options?.strict !== undefined ? { strict: options.strict } : {}),
      hasErrorHandler: built.hasErrorHandler,
      existingChecks: checks,
    });
    checks.push(...securityChecks);
  }
  const errors = checks.filter((c) => c.severity === 'error').length;
  const warnings = checks.filter((c) => c.severity === 'warning').length;
  const info = checks.filter((c) => c.severity === 'info').length;
  const status: DoctorReport['status'] = errors > 0 ? 'unhealthy' : warnings > 0 ? 'degraded' : 'healthy';

  return {
    schema: 'nextrush.doctor.v1',
    status,
    environment: built.model.environment,
    summary: { errors, warnings, info },
    checks,
  };
}

export function doctor(app: Application, options?: DoctorOptions): DoctorReport {
  return doctorFromBuildResult(buildApplicationModelInternal(app), options);
}

function matchPattern(pattern: string, path: string): Record<string, string> | null {
  if ((pattern.length > 1 && pattern.endsWith('/')) !== (path.length > 1 && path.endsWith('/'))) {
    return null;
  }
  const pSegs = pattern.split('/').filter(Boolean);
  const uSegs = path.split('/').filter(Boolean);
  const params: Record<string, string> = {};
  for (let i = 0; i < pSegs.length; i++) {
    const p = pSegs[i];
    if (p === undefined) return null;
    const u = uSegs[i];
    if (u === undefined) return null;
    if (p === '*' || p.startsWith('*')) {
      Object.defineProperty(params, '*', { value: uSegs.slice(i).join('/'), enumerable: true, writable: true, configurable: true });
      return params;
    }
    if (p.startsWith(':')) {
      Object.defineProperty(params, p.slice(1), { value: u, enumerable: true, writable: true, configurable: true });
    } else if (p !== u) {
      return null;
    }
  }
  return pSegs.length === uSegs.length ? params : null;
}

interface LiveMatchResult {
  readonly routePattern?: string;
  readonly params?: Readonly<Record<string, string>>;
}

interface LiveMatchableRouter {
  match?: (method: string, path: string) => LiveMatchResult | null | undefined;
  matchesMountPrefix?: (path: string, prefix: string) => string | undefined;
}

function joinMountPattern(prefix: string, pattern: string): string {
  if (!prefix || prefix === '/') return pattern || '/';
  const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  const cleanPath = pattern.startsWith('/') ? pattern : `/${pattern}`;
  return cleanPath === '/' ? cleanPrefix : `${cleanPrefix}${cleanPath}`;
}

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
        const params = matchPattern(r.path, path);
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
      const params = matchPattern(r.path, path);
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

function normalizeAxExplainPath(rawPath: string): string {
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
    try {
      const parsed = new URL(rawPath).pathname;
      return parsed.length > 0 ? parsed : '/';
    } catch {
      const fallback = rawPath.split(/[?#]/, 1)[0];
      return fallback !== undefined && fallback.length > 0 ? fallback : '/';
    }
  }
  const bare = rawPath.split(/[?#]/, 1)[0] ?? '';
  return bare.length > 0 ? bare : '/';
}

export function explain(app: Application, method: string, rawPath: string): RouteExplainReport {
  const upperMethod = method.toUpperCase();
  const path = normalizeAxExplainPath(rawPath);
  const model = buildApplicationModel(app);
  const candidates = model.routes.map((r) => `${r.method} ${r.path}`);

  const live = liveMatchApplication(app, model, upperMethod, path);
  if (live.hit !== undefined) {
    const hit = live.hit;
    const reg =
      hit.routeEntry ??
      model.routes.find(
        (r) =>
          (r.method === upperMethod || r.method === '*') &&
          r.path === hit.pattern &&
          r.mountPrefix === hit.mountPrefix,
      ) ??
      model.routes.find(
        (r) => (r.method === upperMethod || r.method === '*') && r.path === hit.pattern,
      );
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
      candidates,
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
  if (model.routes.some((r) => (r.method === upperMethod || r.method === '*') && matchPattern(r.path.toLowerCase(), lowerPath) !== null)) {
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
  for (const r of routes) {
    if (r.method !== upperMethod && r.method !== '*') continue;
    if (
      r.mountPrefix &&
      r.mountPrefix !== '/' &&
      (path === r.mountPrefix || path.startsWith(`${r.mountPrefix}/`))
    ) {
      const doubled = `${r.mountPrefix}${path}`;
      if (matchPattern(r.path, doubled) !== null) {
        return r;
      }
    }
  }
  const segments = path.split('/').filter(Boolean);
  for (let w = 1; w <= Math.floor(segments.length / 2); w++) {
    for (let i = 0; i + 2 * w <= segments.length; i++) {
      let repeated = true;
      for (let k = 0; k < w; k++) {
        if (segments[i + k] !== segments[i + w + k]) {
          repeated = false;
          break;
        }
      }
      if (repeated) {
        const collapsed = '/' + [...segments.slice(0, i), ...segments.slice(i + w)].join('/');
        const hit = routes.find(
          (r) => (r.method === upperMethod || r.method === '*') && matchPattern(r.path, collapsed) !== null,
        );
        if (hit !== undefined) return hit;
      }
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
      const pathOk = r.path === filterPath || r.path.includes(filterPath) || matchPattern(r.path, filterPath) !== null;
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
