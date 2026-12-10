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

export function buildApplicationModel(app: Application): ApplicationModel {
  const appAny = app as unknown as {
    router?: unknown;
    isProduction?: boolean;
    extensionNames?: ReadonlySet<string>;
    _flags?: number;
    [INSPECT_PROVIDER]?: () => AppLedgerSnapshot;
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
    checks,
    missingProviders,
  };
}
