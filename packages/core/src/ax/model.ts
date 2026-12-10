import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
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
  readonly middleware?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

interface AppLedgerSnapshot {
  readonly middleware: readonly MiddlewareIdentity[];
  readonly mounts: readonly ApplicationMountRecord[];
}

function toStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string') : [];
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

function extractRoutesFromRouter(
  router: unknown,
  mountPrefix?: string,
): { routes: ApplicationModel['routes'][number][]; providerFound: boolean } {
  if (router === null || typeof router !== 'object') {
    return { routes: [], providerFound: false };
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

  const routes: ApplicationModel['routes'][number][] = rawRoutes.map((r) => {
    const rawPath = typeof r.path === 'string' ? r.path : '/';
    const fullPath = mountPrefix ? joinPaths(mountPrefix, rawPath) : rawPath;
    const method = (typeof r.method === 'string' ? r.method.toUpperCase() : 'GET') as HttpMethod | '*';
    return {
      method,
      path: fullPath,
      ...(mountPrefix !== undefined ? { mountPrefix } : r.mountPrefix !== undefined ? { mountPrefix: r.mountPrefix } : {}),
      state: r.state ?? (providerFound ? 'declared' : 'inferred'),
      ...(r.origin !== undefined ? { origin: r.origin } : {}),
      ...(r.schemas !== undefined ? { schemas: r.schemas } : {}),
      middleware: toStringList(r.middleware),
      ...(r.metadata !== undefined ? { metadata: r.metadata } : {}),
    };
  });

  return { routes, providerFound };
}

function computeHashes(
  routes: ApplicationModel['routes'],
  mounts: ApplicationModel['mounts'],
  middleware: ApplicationModel['middleware'],
  extensions: readonly string[],
  environment: string,
): ModelHashes {
  const apiCanonical = routes
    .map((r) => `${r.method} ${r.path} ${JSON.stringify(r.schemas ?? null)} ${JSON.stringify(r.metadata ?? null)}`)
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
    ...middleware
      .filter((m) => m.category === 'security' || /cors|csrf|helmet|rate|auth|security/i.test(m.name))
      .map((m) => `sec:${m.name}:${m.scope}`)
      .sort(),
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
  readonly [key: string]: unknown;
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

  if (appAny.router !== undefined) {
    const rootRes = extractRoutesFromRouter(appAny.router);
    allRoutes.push(...rootRes.routes);
    if (!rootRes.providerFound) {
      missingProviders.push('router');
    }
  } else {
    missingProviders.push('router');
  }

  const mounts: ApplicationModel['mounts'][number][] = ledger.mounts.map((m) => {
    const childRes = extractRoutesFromRouter(m.router, m.prefix);
    allRoutes.push(...childRes.routes);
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

  const mwStack = (appAny as { middlewareStack?: readonly unknown[] }).middlewareStack;
  if (Array.isArray(mwStack) && mwStack.length > 1) {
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
  if (di !== undefined && Array.isArray(di.providers)) {
    const providers: readonly DiProviderLike[] = di.providers;
    for (const provider of providers) {
      if (provider.bubbled === true) {
        const token = typeof provider.token === 'string' ? provider.token : 'unknown';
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

  const hashes = computeHashes(allRoutes, mounts, ledger.middleware, extensions, environment);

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
