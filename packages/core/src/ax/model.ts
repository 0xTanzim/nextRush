import { describeThrown } from '@nextrush/errors';
import {
  DOCTOR_PROVIDER,
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  MIDDLEWARE_NAME_KEY,
  type ApplicationModel,
  type DoctorCheck,
  type HttpMethod,
  type KnowledgeState,
  type MiddlewareIdentity,
  type ModelHashes,
  type SourceOrigin,
} from '@nextrush/types';
import type { Application } from '../application';
import type { ApplicationMountRecord } from '../ax-ledger';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a32(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

interface RawRouterRoute {
  readonly method?: string;
  readonly path?: string;
  readonly mountPrefix?: string;
  readonly state?: KnowledgeState;
  readonly origin?: SourceOrigin;
  readonly schemas?: ApplicationModel['routes'][number]['schemas'];
  readonly middleware?: readonly unknown[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

interface AppLedgerSnapshot {
  readonly middleware: readonly MiddlewareIdentity[];
  readonly mounts: readonly ApplicationMountRecord[];
}

function resolveMiddlewareName(item: unknown): string | undefined {
  if (typeof item === 'string') return item;
  if (typeof item === 'function') {
    const tagged = item as unknown as Record<symbol, unknown>;
    const meta = tagged[MIDDLEWARE_META];
    if (
      meta !== null &&
      typeof meta === 'object' &&
      'name' in meta &&
      typeof (meta as { name?: unknown }).name === 'string' &&
      (meta as { name: string }).name.length > 0
    ) {
      return (meta as { name: string }).name;
    }
    const explicit = tagged[MIDDLEWARE_NAME_KEY];
    if (typeof explicit === 'string' && explicit.length > 0) return explicit;
    return item.name || 'anonymous';
  }
  if (
    item !== null &&
    typeof item === 'object' &&
    'name' in item &&
    typeof (item as { name?: unknown }).name === 'string' &&
    (item as { name: string }).name.length > 0
  ) {
    return (item as { name: string }).name;
  }
  return undefined;
}

function isSecurityMiddlewareItem(item: unknown): boolean {
  if (typeof item === 'function') {
    const meta = (item as unknown as Record<symbol, unknown>)[MIDDLEWARE_META];
    if (meta !== null && typeof meta === 'object' && (meta as { category?: unknown }).category === 'security') {
      return true;
    }
  } else if (item !== null && typeof item === 'object' && (item as { category?: unknown }).category === 'security') {
    return true;
  }
  const name = resolveMiddlewareName(item);
  return name !== undefined && SECURITY_MW_RE.test(name);
}

function toMiddlewareNameList(value: unknown): { readonly names: string[]; readonly securityNames: string[] } {
  if (!Array.isArray(value)) return { names: [], securityNames: [] };
  const names: string[] = [];
  const securityNames: string[] = [];
  for (const item of value) {
    const name = resolveMiddlewareName(item);
    if (name !== undefined) {
      names.push(name);
      if (isSecurityMiddlewareItem(item)) securityNames.push(name);
    }
  }
  return { names, securityNames };
}

function joinPaths(prefix: string, path: string): string {
  if (!prefix || prefix === '/') return path || '/';
  const cleanPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return cleanPath === '/' ? cleanPrefix : `${cleanPrefix}${cleanPath}`;
}

function providerRoutes(snapshot: unknown): readonly RawRouterRoute[] {
  if (snapshot === null || typeof snapshot !== 'object') return [];
  const fragment: unknown = 'data' in snapshot && typeof snapshot.data === 'object' && snapshot.data !== null ? snapshot.data : snapshot;
  if (fragment === null || typeof fragment !== 'object') return [];
  if ('routes' in fragment && Array.isArray(fragment.routes)) return fragment.routes as readonly RawRouterRoute[];
  if ('registrations' in fragment && Array.isArray(fragment.registrations)) {
    return fragment.registrations as readonly RawRouterRoute[];
  }
  return [];
}

function extractRouteSchemas(
  r: RawRouterRoute,
): ApplicationModel['routes'][number]['schemas'] | undefined {
  if (r.schemas !== undefined) return r.schemas;
  const meta: unknown = r.metadata;
  if (typeof meta === 'object' && meta !== null && 'request' in meta) {
    const req = (meta as { request?: unknown }).request;
    if (req !== null && typeof req === 'object' && !Array.isArray(req)) {
      return req;
    }
  }
  return undefined;
}

export function safeStableJson(value: unknown, seen = new WeakSet<object>(), depth = 0): string {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return 'null';
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'bigint') return JSON.stringify(`${String(value)}n`);
  if (depth > 16) return '"[MAX_DEPTH]"';
  if (typeof value === 'object') {
    if (seen.has(value)) return '"[CIRCULAR]"';
    seen.add(value);
    try {
      if (value instanceof Date) {
        return JSON.stringify(['Date', Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()]);
      }
      if (value instanceof RegExp) {
        return JSON.stringify(['RegExp', value.source, value.flags]);
      }
      if (value instanceof Set) {
        const items = Array.from(value, (item) => safeStableJson(item, seen, depth + 1)).sort();
        return `["Set",[${items.join(',')}]]`;
      }
      if (value instanceof Map) {
        const entries = Array.from(
          value.entries(),
          ([k, v]) => `[${safeStableJson(k, seen, depth + 1)},${safeStableJson(v, seen, depth + 1)}]`,
        ).sort();
        return `["Map",[${entries.join(',')}]]`;
      }
      if (Array.isArray(value)) {
        return `[${value.map((item) => safeStableJson(item, seen, depth + 1)).join(',')}]`;
      }
      const rec = value as Record<string, unknown>;
      try {
        const toJson = rec.toJSON;
        if (typeof toJson === 'function') {
          const jsonVal: unknown = (toJson as () => unknown).call(value);
          if (jsonVal !== value) return safeStableJson(jsonVal, seen, depth + 1);
        }
      } catch {
        return '"[UNSERIALIZABLE]"';
      }
      let keys: string[];
      try {
        keys = Object.keys(rec).sort();
      } catch {
        return '"[UNSERIALIZABLE]"';
      }
      const parts: string[] = [];
      for (const k of keys) {
        let v: unknown;
        try {
          v = rec[k];
        } catch {
          parts.push(`${JSON.stringify(k)}:"[UNSERIALIZABLE]"`);
          continue;
        }
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        parts.push(`${JSON.stringify(k)}:${safeStableJson(v, seen, depth + 1)}`);
      }
      return `{${parts.join(',')}}`;
    } finally {
      seen.delete(value);
    }
  }
  return 'null';
}

export function extractRoutesFromRouter(
  router: unknown,
  mountPrefix?: string,
): {
  routes: ApplicationModel['routes'][number][];
  securityEntries: string[];
  providerFound: boolean;
} {
  if (router === null || typeof router !== 'object') {
    return { routes: [], securityEntries: [], providerFound: false };
  }
  const provider = (router as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  let rawRoutes: readonly RawRouterRoute[] = [];
  let providerFound = false;

  if (typeof provider === 'function') {
    providerFound = true;
    rawRoutes = providerRoutes(provider.call(router));
  } else if (typeof (router as { getRoutes?: unknown }).getRoutes === 'function') {
    rawRoutes = (router as { getRoutes: () => readonly RawRouterRoute[] }).getRoutes();
  }

  const securityEntries: string[] = [];
  const routes: ApplicationModel['routes'][number][] = rawRoutes.map((r) => {
    const rawPath = typeof r.path === 'string' ? r.path : '/';
    const fullPath = mountPrefix ? joinPaths(mountPrefix, rawPath) : rawPath;
    const method = (typeof r.method === 'string' ? r.method.toUpperCase() : 'GET') as HttpMethod | '*';
    const schemas = extractRouteSchemas(r);
    const mw = toMiddlewareNameList(r.middleware);
    for (const secName of mw.securityNames) {
      securityEntries.push(`rsec:${method}:${fullPath}:${secName}`);
    }
    return {
      method,
      path: fullPath,
      ...(mountPrefix !== undefined ? { mountPrefix } : r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
      state: r.state ?? (providerFound ? 'declared' : 'inferred'),
      ...(r.origin !== undefined ? { origin: r.origin } : {}),
      ...(schemas !== undefined ? { schemas } : {}),
      middleware: mw.names,
      ...(r.metadata !== undefined ? { metadata: r.metadata } : {}),
    };
  });

  return { routes, securityEntries, providerFound };
}

const SECURITY_MW_RE = /cors|csrf|helmet|rate|auth|admin|guard|security|jwt|rbac|acl/i;

function computeHashes(
  routes: ApplicationModel['routes'],
  mounts: ApplicationModel['mounts'],
  middleware: ApplicationModel['middleware'],
  extensions: readonly string[],
  environment: string,
  routeSecurityEntries: readonly string[],
): ModelHashes {
  const apiCanonical = routes
    .map(
      (r) =>
        `${r.method} ${r.path} ${safeStableJson(r.middleware)} ${safeStableJson(r.schemas ?? null)} ${safeStableJson(r.metadata ?? null)}`,
    )
    .sort()
    .join('\n');
  const topologyCanonical = [
    ...mounts.map((m) => `mount:${m.prefix}:${m.state}:${String(m.childrenCount)}`),
    ...middleware.map((m) => `mw:${m.name}:${m.scope}:${m.state}`),
    ...extensions.map((e) => `ext:${e}`),
  ]
    .sort()
    .join('\n');
  const securityCanonical = [
    `env:${environment}`,
    ...[
      ...middleware
        .filter((m) => m.category === 'security' || SECURITY_MW_RE.test(m.name))
        .map((m) => `sec:${m.name}:${m.scope}`),
      ...routeSecurityEntries,
    ].sort(),
  ].join('\n');

  const apiHash = fnv1a32(apiCanonical);
  const topologyHash = fnv1a32(topologyCanonical);
  const securityHash = fnv1a32(securityCanonical);
  const modelHash = fnv1a32(`${apiHash}|${topologyHash}|${securityHash}`);
  return { apiHash, topologyHash, securityHash, modelHash };
}

const CLASS_INSPECTION_KEY = Symbol.for('nextrush.class.inspection');
const CLASS_CONTAINER_KEY = Symbol.for('nextrush.class.container');

interface DiProviderLike {
  readonly token?: string;
  readonly declaredScope?: string;
  readonly effectiveScope?: string;
  readonly bubbled?: boolean;
  readonly bubbledFrom?: string;
}

interface DiInspectionLike {
  readonly providers?: readonly DiProviderLike[];
  readonly checks?: readonly unknown[];
  readonly [key: string]: unknown;
}

function normalizeDoctorCheck(value: unknown): DoctorCheck | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    typeof r.code !== 'string' ||
    (r.severity !== 'error' && r.severity !== 'warning' && r.severity !== 'info') ||
    typeof r.target !== 'string' ||
    typeof r.message !== 'string' ||
    typeof r.fix !== 'string'
  ) {
    return undefined;
  }
  const state =
    r.state === 'declared' || r.state === 'observed' || r.state === 'inferred' || r.state === 'unknown' // capability-exempt: KnowledgeState literal, not a runtime identity check
      ? r.state
      : undefined;
  return {
    id: r.id,
    code: r.code,
    severity: r.severity,
    target: r.target,
    message: r.message,
    fix: r.fix,
    retryable: r.retryable === true,
    ...(state !== undefined ? { state } : {}),
  };
}

function collectDoctorProviderChecks(target: unknown, label: string, out: DoctorCheck[]): void {
  if (target === null || typeof target !== 'object') return;
  const provider = (target as Partial<Record<symbol, unknown>>)[DOCTOR_PROVIDER];
  if (typeof provider !== 'function') return;
  try {
    const raw: unknown = (provider as () => unknown).call(target);
    const items = Array.isArray(raw)
      ? raw
      : raw !== null && typeof raw === 'object' && 'checks' in raw && Array.isArray((raw as { checks?: unknown }).checks)
        ? (raw as { checks: unknown[] }).checks
        : [];
    for (const item of items) {
      const normalized = normalizeDoctorCheck(item);
      if (
        normalized !== undefined &&
        !out.some((existing) => existing.code === normalized.code && existing.target === normalized.target)
      ) {
        out.push(normalized);
      }
    }
  } catch (err) {
    out.push({
      id: `ax-provider-error-${label}`,
      code: 'NR_AX_PROVIDER_ERROR',
      severity: 'warning',
      target: label,
      message: `DOCTOR_PROVIDER on ${label} threw: ${describeThrown(err)}`,
      fix: `Inspect the [DOCTOR_PROVIDER]() implementation on ${label} so it returns valid DoctorCheck entries without throwing.`,
      retryable: false,
      state: 'observed',
    });
  }
}

function isWildcardShadowing(earlier: string, later: string): boolean {
  if (!earlier.endsWith('/*') && earlier !== '/*') return false;
  const prefix = earlier === '/*' ? '/' : earlier.slice(0, -1);
  return later.startsWith(prefix) && later !== earlier;
}

function extractDiInspection(appAny: Record<string | symbol, unknown>): DiInspectionLike | undefined {
  const classInspect = appAny[CLASS_INSPECTION_KEY];
  if (typeof classInspect === 'function') {
    const res: unknown = (classInspect as () => unknown)();
    if (res !== null && typeof res === 'object') return res as DiInspectionLike;
  }
  const container = appAny.container ?? appAny[CLASS_CONTAINER_KEY];
  if (container === null || typeof container !== 'object') return undefined;
  const containerRec = container as Record<string | symbol, unknown>;
  if (typeof containerRec.inspect === 'function') {
    const res: unknown = (containerRec.inspect as () => unknown)();
    if (res !== null && typeof res === 'object') return res as DiInspectionLike;
  }
  const provider = containerRec[INSPECT_PROVIDER];
  if (typeof provider === 'function') {
    const fragment: unknown = (provider as () => unknown).call(container);
    if (fragment !== null && typeof fragment === 'object') {
      const data = 'data' in fragment ? (fragment as { data?: unknown }).data : fragment;
      if (data !== null && typeof data === 'object') return data as DiInspectionLike;
    }
  }
  return undefined;
}

export function buildApplicationModel(app: Application): ApplicationModel {
  const appAny = app as unknown as {
    router?: unknown;
    container?: unknown;
    isProduction?: boolean;
    extensionNames?: ReadonlySet<string>;
    _flags?: number;
    [INSPECT_PROVIDER]?: () => AppLedgerSnapshot;
    [key: symbol]: unknown;
  };

  const environment = appAny.isProduction ? 'production' : 'development';
  const ready = typeof appAny._flags === 'number' ? (appAny._flags & 1) !== 0 : false;
  const extensions = appAny.extensionNames ? Array.from(appAny.extensionNames) : [];

  const ledger: AppLedgerSnapshot =
    typeof appAny[INSPECT_PROVIDER] === 'function'
      ? appAny[INSPECT_PROVIDER]()
      : { middleware: [], mounts: [] };

  const missingProviders: string[] = [];
  const checks: DoctorCheck[] = [];
  const allRoutes: ApplicationModel['routes'][number][] = [];
  const routeSecurityEntries: string[] = [];

  const rootRouteKeys = new Set<string>();
  if (appAny.router !== undefined) {
    const rootRes = extractRoutesFromRouter(appAny.router);
    allRoutes.push(...rootRes.routes);
    for (const r of rootRes.routes) {
      if (r.mountPrefix !== undefined) rootRouteKeys.add(`${r.method} ${r.path}`);
    }
    routeSecurityEntries.push(...rootRes.securityEntries);
    if (!rootRes.providerFound) {
      missingProviders.push('router');
    }
  } else {
    missingProviders.push('router');
  }

  const mounts: ApplicationModel['mounts'][number][] = ledger.mounts.map((m) => {
    const childRes = extractRoutesFromRouter(m.router, m.prefix);
    for (const r of childRes.routes) {
      if (m.baked !== true || !rootRouteKeys.has(`${r.method} ${r.path}`)) allRoutes.push(r);
    }
    routeSecurityEntries.push(...childRes.securityEntries);
    if (!childRes.providerFound) {
      missingProviders.push(`mount:${m.prefix}`);
    }
    return {
      prefix: m.prefix,
      state: m.state,
      childrenCount: childRes.routes.length,
    };
  });

  const unknownMwCount = ledger.middleware.filter((m) => m.state === 'unknown').length; // capability-exempt: KnowledgeState literal, not a runtime identity check
  if (unknownMwCount > 0) {
    checks.push({
      id: 'NR_AX_OPAQUE_MIDDLEWARE',
      code: 'NR_AX_OPAQUE_MIDDLEWARE',
      severity: 'info',
      target: 'Application.middleware',
      message: `${String(unknownMwCount)} middleware function(s) have no MIDDLEWARE_META tag (state: "unknown").`,
      fix: 'Stamp MIDDLEWARE_META on custom middleware or use built-in @nextrush/middleware/* helpers for full AX visibility.',
      retryable: false,
      state: 'observed',
    });
  }

  const mountSeqs = ledger.mounts
    .map((m) => m.seq)
    .filter((s): s is number => typeof s === 'number');
  let orderingReported = false;
  if (mountSeqs.length > 0) {
    const firstMountSeq = Math.min(...mountSeqs);
    const misordered = ledger.middleware.some(
      (m) => m.category === 'error-handling' && typeof m.seq === 'number' && m.seq > firstMountSeq
    );
    if (misordered) {
      orderingReported = true;
      checks.push({
        id: 'ERROR_HANDLER_AFTER_ROUTES',
        code: 'ERROR_HANDLER_AFTER_ROUTES',
        severity: 'warning',
        target: 'Application.middleware',
        message: 'errorHandler() is registered after one or more mounted routes and will not catch errors thrown by earlier routes.',
        fix: 'Register app.use(errorHandler()) before calling app.route(...) so it wraps all downstream routes.',
        retryable: false,
        state: 'observed',
      });
    }
  }

  const mwStack = (appAny as { middlewareStack?: readonly unknown[] }).middlewareStack;
  if (
    !orderingReported &&
    mountSeqs.length < ledger.mounts.length &&
    Array.isArray(mwStack) &&
    mwStack.length > 1
  ) {
    let firstRouteMountIdx = -1;
    let misorderedErrorHandler = false;
    for (let i = 0; i < mwStack.length; i++) {
      const fn = mwStack[i] as Partial<Record<symbol, unknown>> | undefined;
      if (!fn) continue;
      if (firstRouteMountIdx === -1 && (fn as { _rm?: number })._rm === 1) {
        firstRouteMountIdx = i;
      } else if (firstRouteMountIdx !== -1) {
        const meta = fn[MIDDLEWARE_META] as { category?: string } | undefined;
        if (meta?.category === 'error-handling') {
          misorderedErrorHandler = true;
          break;
        }
      }
    }
    if (misorderedErrorHandler) {
      checks.push({
        id: 'ERROR_HANDLER_AFTER_ROUTES',
        code: 'ERROR_HANDLER_AFTER_ROUTES',
        severity: 'warning',
        target: 'Application.middleware',
        message: 'errorHandler() is registered after one or more mounted routes and will not catch errors thrown by earlier routes.',
        fix: 'Register app.use(errorHandler()) before calling app.route(...) so it wraps all downstream routes.',
        retryable: false,
        state: 'observed',
      });
    }
  }

  const seenRouteKeys = new Set<string>();
  const duplicateKeys = new Set<string>();
  for (let i = 0; i < allRoutes.length; i++) {
    const cur = allRoutes[i];
    if (!cur) continue;
    const key = `${cur.method} ${cur.path}`;
    if (seenRouteKeys.has(key) && !duplicateKeys.has(key)) {
      duplicateKeys.add(key);
      checks.push({
        id: `duplicate-${cur.method}-${cur.path}`,
        code: 'NR_RTR_DUPLICATE_ROUTE',
        severity: 'warning',
        target: key,
        message: `Route "${key}" is registered more than once across the application and mounted routers.`,
        fix: `Remove the duplicate registration for "${key}" or mount one router under a distinct prefix.`,
        retryable: false,
        state: 'declared',
      });
    } else {
      seenRouteKeys.add(key);
    }

    if (!cur.path.includes('*')) continue;
    for (let j = i + 1; j < allRoutes.length; j++) {
      const later = allRoutes[j];
      if (!later) continue;
      if (
        (cur.method === later.method || cur.method === '*' || later.method === '*') &&
        isWildcardShadowing(cur.path, later.path)
      ) {
        checks.push({
          id: `shadowed-${later.method}-${later.path}`,
          code: 'NR_RTR_SHADOWED_ROUTE',
          severity: 'warning',
          target: `${later.method} ${later.path}`,
          message: `Wildcard route "${cur.method} ${cur.path}" was registered before "${later.method} ${later.path}".`,
          fix: `Register static/narrower routes like "${later.path}" before wildcard "${cur.path}".`,
          retryable: false,
          state: 'inferred',
        });
      }
    }
  }

  const di = extractDiInspection(appAny);
  const bubbledTargets = new Set<string>();
  if (di !== undefined && Array.isArray(di.providers)) {
    const providers: readonly DiProviderLike[] = di.providers;
    for (const provider of providers) {
      if (provider.bubbled === true) {
        const token = typeof provider.token === 'string' ? provider.token : 'unknown';
        bubbledTargets.add(token);
        const declaredScope = typeof provider.declaredScope === 'string' ? provider.declaredScope : 'singleton';
        const effectiveScope = typeof provider.effectiveScope === 'string' ? provider.effectiveScope : 'request';
        const bubbledFrom = typeof provider.bubbledFrom === 'string' ? provider.bubbledFrom : 'unknown';
        checks.push({
          id: `di-bubbled-${token}`,
          code: 'NR_DI_SCOPE_BUBBLED',
          severity: 'warning',
          target: token,
          message: `${token} was declared as "${declaredScope}" but bubbled to "${effectiveScope}" due to dependency "${bubbledFrom}".`,
          fix: `Align ${token} scope to "${effectiveScope}" or change "${bubbledFrom}" to singleton.`,
          retryable: false,
          state: 'observed',
        });
      }
    }
  }
  if (di !== undefined) {
    try {
      const diChecks = di.checks;
      if (Array.isArray(diChecks)) {
        for (const item of diChecks) {
          const normalized = normalizeDoctorCheck(item);
          if (normalized === undefined) continue;
          if (normalized.code === 'NR_CHECK_SCOPE_BUBBLED' && bubbledTargets.has(normalized.target)) continue;
          if (!checks.some((existing) => existing.code === normalized.code && existing.target === normalized.target)) {
            checks.push(normalized);
          }
        }
      }
    } catch (err) {
      checks.push({
        id: 'ax-di-checks-error',
        code: 'NR_AX_PROVIDER_ERROR',
        severity: 'warning',
        target: 'DI.checks',
        message: `Reading DI inspection checks threw: ${describeThrown(err)}`,
        fix: 'Ensure DI inspection returns a plain array of DoctorCheck objects.',
        retryable: false,
        state: 'observed',
      });
    }
  }

  collectDoctorProviderChecks(appAny, 'Application', checks);
  if (appAny.router !== undefined) collectDoctorProviderChecks(appAny.router, 'Router', checks);
  for (const m of ledger.mounts) collectDoctorProviderChecks(m.router, `mount:${m.prefix}`, checks);
  const container = appAny.container ?? appAny[CLASS_CONTAINER_KEY];
  if (container !== undefined) collectDoctorProviderChecks(container, 'Container', checks);

  const hashes = computeHashes(allRoutes, mounts, ledger.middleware, extensions, environment, routeSecurityEntries);

  return {
    schema: 'nextrush.model.v1',
    environment,
    ready,
    hashes,
    routes: allRoutes,
    mounts,
    middleware: ledger.middleware,
    extensions,
    ...(di !== undefined ? { di } : {}),
    checks,
    missingProviders,
  };
}
