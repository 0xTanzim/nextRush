import { HTTP_METHODS } from '@nextrush/http-codec/http';
import {
  collectCollapsedDuplicatePaths,
  normalizeAxExplainPath,
} from '@nextrush/http-codec/text';
import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  AXFragment,
  CompiledRouteIR,
  DoctorCheck,
  DoctorReport,
  HttpMethod,
  Middleware,
  MiddlewareIdentity,
  RouteExplainReport,
  RouteMetadata,
  SourceOrigin,
} from '@nextrush/types';
import { matchesPatternCaseInsensitive } from './explain-pattern';
import type { Router, RouterLedgerSnapshot } from './router';
import {
  ROUTER_LEDGER,
  routerOriginHook,
  type RouterInternalLedger,
} from './router-internals';

function captureSourceOrigin(): SourceOrigin | undefined {
  const stack = new Error().stack;
  if (!stack) return undefined;
  const lines = stack.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (
      !line ||
      line.includes('packages/router/src/') ||
      line.includes('packages/router/dist/') ||
      line.includes('@nextrush/router')
    ) {
      continue;
    }
    const match =
      /\(([^()]+):(\d+):(\d+)\)\s*$/.exec(line) ?? /at\s+([^()\s]+):(\d+):(\d+)\s*$/.exec(line);
    if (match?.[1] && match[2] && match[3]) {
      return {
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
      };
    }
  }
  return undefined;
}

routerOriginHook.capture = captureSourceOrigin;

export interface InspectedRoute {
  readonly method: HttpMethod | '*';
  readonly path: string;
  readonly mountPrefix?: string;
  readonly groupPrefix?: string;
  readonly state: 'declared';
  readonly origin?: SourceOrigin;
  readonly metadata?: RouteMetadata;
  readonly middleware: readonly MiddlewareIdentity[];
}

export interface RouterInspection {
  readonly schema: 'nextrush.router.ax.v1';
  readonly options: {
    readonly prefix: string;
    readonly caseSensitive: boolean;
    readonly strict: boolean;
  };
  readonly routes: readonly InspectedRoute[];
  readonly mounts: readonly {
    readonly prefix: string;
    readonly middlewareCount: number;
    readonly childrenCount: number;
    readonly state: 'declared';
    readonly origin?: SourceOrigin;
  }[];
  readonly groups: readonly {
    readonly prefix: string;
    readonly middlewareCount: number;
    readonly state: 'declared';
    readonly origin?: SourceOrigin;
  }[];
  readonly middleware: readonly MiddlewareIdentity[];
}

function identifyMiddleware(
  mw: Middleware,
  scope: MiddlewareIdentity['scope']
): MiddlewareIdentity {
  const carrier = mw as unknown as Partial<Record<symbol, unknown>>;
  const meta = carrier[MIDDLEWARE_META] as
    | { readonly name?: string; readonly category?: string; readonly origin?: SourceOrigin }
    | undefined;
  if (meta && typeof meta.name === 'string' && meta.name.length > 0) {
    return {
      name: meta.name,
      ...(meta.category !== undefined ? { category: meta.category } : {}),
      scope,
      state: 'declared',
      ...(meta.origin !== undefined ? { origin: meta.origin } : {}),
    };
  }
  const namedKey = carrier[MIDDLEWARE_NAME_KEY];
  if (typeof namedKey === 'string' && namedKey.length > 0) {
    return {
      name: namedKey,
      scope,
      state: 'declared',
    };
  }
  return {
    name: 'anonymous',
    scope,
    state: 'unknown',
  };
}

function readLedger(router: Router): RouterLedgerSnapshot {
  const carrier = router as unknown as {
    readonly matchingOptions?: {
      readonly prefix: string;
      readonly caseSensitive: boolean;
      readonly strict: boolean;
      readonly decode: boolean;
    };
    [ROUTER_LEDGER]?: () => RouterInternalLedger;
    [INSPECT_PROVIDER]?: () => AXFragment;
  };
  if (typeof carrier[ROUTER_LEDGER] === 'function') {
    const ledger = carrier[ROUTER_LEDGER]();
    const opts = carrier.matchingOptions;
    return {
      prefix: opts?.prefix ?? '',
      caseSensitive: opts?.caseSensitive ?? false,
      strict: opts?.strict ?? false,
      decode: opts?.decode ?? true,
      routerMiddleware: ledger.routerMiddleware,
      mounts: ledger.mounts,
      groups: ledger.groups,
      routes: router.compileRoutes(),
    };
  }
  const fragment = carrier[INSPECT_PROVIDER]?.();
  if (fragment?.data && typeof fragment.data === 'object') {
    return fragment.data as RouterLedgerSnapshot;
  }
  const opts = carrier.matchingOptions;
  return {
    prefix: opts?.prefix ?? '',
    caseSensitive: opts?.caseSensitive ?? false,
    strict: opts?.strict ?? false,
    decode: opts?.decode ?? true,
    routerMiddleware: [],
    mounts: [],
    groups: [],
    routes: router.compileRoutes(),
  };
}

export function inspectRouter(router: Router): RouterInspection {
  const ledger = readLedger(router);
  const routerMiddleware = ledger.routerMiddleware.map((mw) => identifyMiddleware(mw, 'router'));

  const seenAnyMethod = new Set<string>();
  const routes: InspectedRoute[] = [];
  for (const r of [...ledger.routes].filter((route) => !route.autoHead).sort((a, b) => a.id - b.id)) {
    if (r.isAnyMethod) {
      const anyKey = `${r.mountPrefix ?? ''}\0${r.pattern}`;
      if (seenAnyMethod.has(anyKey)) continue;
      seenAnyMethod.add(anyKey);
    }
    routes.push({
      method: r.isAnyMethod ? '*' : r.method,
      path: r.pattern,
      ...(r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
      ...(r.groupPrefix !== undefined ? { groupPrefix: r.groupPrefix } : {}),
      state: 'declared',
      ...(r.origin !== undefined ? { origin: r.origin } : {}),
      ...(r.metadata !== undefined ? { metadata: r.metadata } : {}),
      middleware: r.stages
        .filter((s) => s.kind !== StageKind.HANDLER)
        .map((s) => identifyMiddleware(s.fn, r.groupPrefix ? 'group' : 'route')),
    });
  }

  return {
    schema: 'nextrush.router.ax.v1',
    options: {
      prefix: ledger.prefix,
      caseSensitive: ledger.caseSensitive,
      strict: ledger.strict,
    },
    routes,
    mounts: ledger.mounts.map((m) => ({
      ...m,
      state: 'declared',
    })),
    groups: ledger.groups.map((g) => ({
      ...g,
      state: 'declared',
    })),
    middleware: routerMiddleware,
  };
}

function isMountWildcardShadowing(earlier: string, later: string): boolean {
  if (!earlier.endsWith('/*') && earlier !== '/*') return false;
  const prefix = earlier === '/*' ? '/' : earlier.slice(0, -1);
  return later.startsWith(prefix) && later !== earlier;
}

function findDoublePrefixTarget(
  router: Router,
  path: string,
  routes: readonly CompiledRouteIR[],
  upperMethod: HttpMethod
): string | undefined {
  for (const r of routes) {
    if (r.method !== upperMethod && !r.isAnyMethod) continue;
    if (
      r.mountPrefix &&
      r.mountPrefix !== '/' &&
      (path === r.mountPrefix || path.startsWith(`${r.mountPrefix}/`))
    ) {
      const doubled = `${r.mountPrefix}${path}`;
      if (r.pattern === doubled) {
        return r.pattern;
      }
      const doubledMatch = router.match(upperMethod, doubled);
      if (doubledMatch) {
        return doubledMatch.routePattern ?? doubled;
      }
    }
  }
  for (const collapsed of collectCollapsedDuplicatePaths(path)) {
    const match = router.match(upperMethod, collapsed);
    if (match) {
      return match.routePattern ?? collapsed;
    }
    if (routes.some((r) => r.pattern === collapsed)) {
      return collapsed;
    }
  }
  return undefined;
}

export function explainRoute(
  router: Router,
  method: HttpMethod | (string & {}),
  rawPath: string
): RouteExplainReport {
  const upperMethod = method.toUpperCase() as HttpMethod;
  const path = normalizeAxExplainPath(rawPath);
  const ledger = readLedger(router);
  const directMatch = router.match(upperMethod, path);

  if (directMatch) {
    const matchedPattern = directMatch.routePattern ?? path;
    const reg = ledger.routes.find(
      (r) => (r.method === upperMethod || r.isAnyMethod) && r.pattern === matchedPattern
    );
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: true,
      state: 'observed',
      matchedRoute: {
        method: upperMethod,
        pattern: matchedPattern,
        ...(reg?.mountPrefix !== undefined ? { mountPrefix: reg.mountPrefix } : {}),
        params: directMatch.params,
        ...(reg?.origin !== undefined ? { origin: reg.origin } : {}),
      },
      reason: 'MATCHED',
      candidates: [],
    };
  }

  const allowedMethods: string[] = [];
  for (const m of HTTP_METHODS) {
    if (m === upperMethod) continue;
    if (router.match(m, path)) {
      allowedMethods.push(m);
    }
  }
  if (allowedMethods.length > 0) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'observed',
      reason: 'METHOD_NOT_ALLOWED',
      allowedMethods,
      candidates: allowedMethods.map((m) => `${m} ${path}`),
      fix: `Send ${allowedMethods.join(' or ')} instead of ${upperMethod} for "${path}", or register router.${upperMethod.toLowerCase()}("${path}", handler).`,
    };
  }

  const toggledSlash = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
  if (router.match(upperMethod, toggledSlash)) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'observed',
      reason: 'TRAILING_SLASH_MISMATCH',
      candidates: [`${upperMethod} ${toggledSlash}`],
      fix: `Request "${toggledSlash}" instead of "${path}", or disable strict trailing-slash mode in createRouter({ strict: false }).`,
    };
  }

  if (ledger.caseSensitive) {
    const caseMatches = ledger.routes.filter(
      (r) =>
        (r.method === upperMethod || r.isAnyMethod) &&
        matchesPatternCaseInsensitive(r.pattern, path)
    );
      if (caseMatches.length > 0 && caseMatches[0]) {
        return {
          schema: 'nextrush.explain.v1',
          method: upperMethod,
          path,
          matched: false,
          state: 'observed',
          reason: 'CASE_MISMATCH',
          candidates: caseMatches.map((r) => `${r.method} ${r.pattern}`),
          fix: `Match the exact casing "${caseMatches[0].pattern}" (router has caseSensitive: true).`,
        };
      }
  }

  const doublePrefixMatch = findDoublePrefixTarget(router, path, ledger.routes, upperMethod);
  if (doublePrefixMatch) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'inferred',
      reason: 'DOUBLE_PREFIX_SUSPECT',
      candidates: [`${upperMethod} ${doublePrefixMatch}`],
      fix: `Remove the duplicated path prefix: request "${doublePrefixMatch}" or check router.mount(prefix, subRouter) / Router({ prefix }).`,
    };
  }

  const suffixMatches = ledger.routes.filter(
    (r) =>
      (r.method === upperMethod || r.isAnyMethod) &&
      path !== '/' &&
      r.pattern.endsWith(path) &&
      r.pattern.length > path.length
  );
  if (suffixMatches.length > 0 && suffixMatches[0]) {
    return {
      schema: 'nextrush.explain.v1',
      method: upperMethod,
      path,
      matched: false,
      state: 'inferred',
      reason: 'PREFIX_NOT_MOUNTED',
      candidates: suffixMatches.map((r) => `${r.method} ${r.pattern}`),
      fix: `Include the mount/router prefix: "${suffixMatches[0].pattern}".`,
    };
  }

  return {
    schema: 'nextrush.explain.v1',
    method: upperMethod,
    path,
    matched: false,
    state: 'observed',
    reason: 'NO_ROUTE',
    candidates: ledger.routes.slice(0, 5).map((r) => `${r.method} ${r.pattern}`),
    fix: `Register a handler for ${upperMethod} ${path} or inspect registered routes via inspectRouter(router).`,
  };
}

export function doctorRouter(router: Router): DoctorReport {
  const inspection = inspectRouter(router);
  const checks: DoctorCheck[] = [];

  if (inspection.routes.length === 0) {
    checks.push({
      id: 'router-empty',
      code: 'NR_RTR_EMPTY',
      severity: 'warning',
      target: '@nextrush/router',
      message: 'Router has zero registered routes.',
      fix: 'Register at least one route with router.get(...) or router.mount(...).',
      retryable: false,
      state: 'declared',
    });
  }

  for (let i = 0; i < inspection.routes.length; i++) {
    const earlier = inspection.routes[i];
    if (!earlier?.path.includes('*')) continue;
    for (let j = i + 1; j < inspection.routes.length; j++) {
      const later = inspection.routes[j];
      if (!later) continue;
      if (
        (earlier.method === later.method || earlier.method === '*' || later.method === '*') &&
        isMountWildcardShadowing(earlier.path, later.path)
      ) {
        checks.push({
          id: `shadowed-${later.method}-${later.path}`,
          code: 'NR_RTR_SHADOWED_ROUTE',
          severity: 'warning',
          target: `${later.method} ${later.path}`,
          message: `Wildcard route "${earlier.method} ${earlier.path}" was registered before "${later.method} ${later.path}".`,
          fix: `Register static/narrower routes like "${later.path}" before wildcard "${earlier.path}".`,
          retryable: false,
          state: 'inferred',
        });
      }
    }
  }

  const opaqueMiddleware = inspection.middleware.filter((m) => m.state !== 'declared');
  if (opaqueMiddleware.length > 0) {
    checks.push({
      id: 'router-opaque-middleware',
      code: 'NR_RTR_OPAQUE_MIDDLEWARE',
      severity: 'info',
      target: '@nextrush/router',
      message: `${String(opaqueMiddleware.length)} router-level middleware function(s) lack MIDDLEWARE_META.`,
      fix: 'Attach MIDDLEWARE_META or MIDDLEWARE_NAME_KEY to custom middleware for clearer traces.',
      retryable: false,
      state: 'observed',
    });
  }

  const errors = checks.filter((c) => c.severity === 'error').length;
  const warnings = checks.filter((c) => c.severity === 'warning').length;
  const info = checks.filter((c) => c.severity === 'info').length;

  return {
    schema: 'nextrush.doctor.v1',
    status: errors > 0 ? 'unhealthy' : warnings > 0 ? 'degraded' : 'healthy',
    environment: 'router',
    summary: { errors, warnings, info },
    checks,
  };
}
