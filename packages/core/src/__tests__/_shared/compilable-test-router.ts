import { HTTP_METHODS } from '@nextrush/http-codec/http';
import { INSPECT_PROVIDER, ROUTE_METADATA, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  Middleware,
  RouteEntry,
  RouteHandler,
  RouteMatch,
  RouteMetadata,
  Router,
  RouterOptions,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { classifyStageEffects, toStageIR } from '@nextrush/stage-meta';

function matchSimplePattern(
  pattern: string,
  reqPath: string,
  caseSensitive: boolean,
  strict: boolean
): Record<string, string> | null {
  let clean = reqPath.replace(/\/{2,}/g, '/') || '/';
  if (!strict && clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  const pat = !strict && pattern.length > 1 && pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  if (pat === clean) return Object.create(null) as Record<string, string>;
  if (!caseSensitive && pat.toLowerCase() === clean.toLowerCase() && !pat.includes(':') && !pat.includes('*')) {
    return Object.create(null) as Record<string, string>;
  }
  const patSegs = pat === '/' ? [] : pat.slice(1).split('/');
  const pathSegs = clean === '/' ? [] : clean.slice(1).split('/');
  const params = Object.create(null) as Record<string, string>;
  for (let i = 0; i < patSegs.length; i++) {
    const p = patSegs[i]!;
    if (p === '*') {
      params['*'] = pathSegs.slice(i).join('/');
      return params;
    }
    if (i >= pathSegs.length) return null;
    const v = pathSegs[i]!;
    if (p.startsWith(':')) {
      const lt = p.indexOf('<');
      const name = lt === -1 ? p.slice(1) : p.slice(1, lt);
      params[name] = v;
    } else if (caseSensitive ? p !== v : p.toLowerCase() !== v.toLowerCase()) {
      return null;
    }
  }
  return patSegs.length === pathSegs.length ? params : null;
}

export function withCompileContract<T extends object>(
  routerLike: T,
  routesProvider: () => readonly CompiledRouteIR[] = () => []
): T & Pick<Router, 'compileRoutes' | 'compileMatcher'> {
  const compileRoutes = (): readonly CompiledRouteIR[] => routesProvider();
  const compileMatcher = (compiled = compileRoutes()): CompiledMatcher => ({
    match(method, path) {
      for (const route of compiled) {
        if (route.method !== method) continue;
        const params = matchSimplePattern(route.pattern, path, false, false);
        if (params !== null) return { route, params };
      }
      return null;
    },
    findAllowed(path) {
      const allowed: HttpMethod[] = [];
      for (const route of compiled) {
        if (matchSimplePattern(route.pattern, path, false, false) !== null && !allowed.includes(route.method)) {
          allowed.push(route.method);
        }
      }
      return { allowed, allowHeader: allowed.join(', ') };
    },
  });
  return Object.assign(routerLike, { compileRoutes, compileMatcher });
}

export interface CompilableTestRouter extends Router {
  mount(path: string | readonly string[], router: Router): this;
  seal(): this;
}

export function createCompilableTestRouter(options: RouterOptions = {}): CompilableTestRouter {
  const caseSensitive = options.caseSensitive ?? false;
  const strict = options.strict ?? false;
  const prefix = options.prefix ?? '';
  let nextId = 2;
  let nextOrdinal = 0;
  let sealed = false;
  const routerMws: Middleware[] = [];
  const entries: {
    id: number;
    method: HttpMethod;
    pattern: string;
    handler: RouteHandler;
    middlewares: Middleware[];
    metadata?: RouteMetadata;
    mountPrefix?: string;
    mountOrdinal?: number;
    autoHead: boolean;
  }[] = [];

  const register = (method: HttpMethod, rawPath: string, routeEntries: RouteEntry[]): void => {
    if (sealed) throw new Error('Router is sealed');
    if (routeEntries.length === 0) return;
    const mws: Middleware[] = [...routerMws];
    let mergedMeta: RouteMetadata | undefined;
    let handler: RouteHandler | undefined;
    for (let i = 0; i < routeEntries.length; i++) {
      const entry = routeEntries[i]!;
      if (typeof entry === 'object' && ROUTE_METADATA in entry) {
        const contribution = entry[ROUTE_METADATA];
        mergedMeta = mergedMeta === undefined ? { ...contribution } : { ...mergedMeta, ...contribution };
      } else if (i === routeEntries.length - 1) {
        handler = entry as RouteHandler;
      } else {
        mws.push(entry as Middleware);
      }
    }
    if (handler === undefined) return;
    const full = `${prefix}${rawPath === '/' && prefix ? '' : rawPath}` || '/';
    entries.push({
      id: nextId++,
      method,
      pattern: full,
      handler,
      middlewares: mws,
      ...(mergedMeta !== undefined ? { metadata: mergedMeta } : {}),
      autoHead: false,
    });
  };

  const compileRoutes = (): readonly CompiledRouteIR[] => {
    const explicitHeadPaths = new Set(entries.filter((e) => e.method === 'HEAD').map((e) => e.pattern));
    const expanded: typeof entries = [];
    for (const e of entries) {
      expanded.push(e);
      if (e.method === 'GET' && !explicitHeadPaths.has(e.pattern)) {
        expanded.push({
          ...e,
          id: e.id + 10_000,
          method: 'HEAD',
          autoHead: true,
        });
      }
    }
    return expanded.map((e) => ({
      id: e.id,
      method: e.method,
      pattern: e.pattern,
      handler: e.handler as unknown as Middleware,
      autoHead: e.autoHead,
      ...(e.metadata !== undefined ? { metadata: e.metadata } : {}),
      ...(e.mountPrefix !== undefined ? { mountPrefix: e.mountPrefix } : {}),
      ...(e.mountOrdinal !== undefined ? { mountOrdinal: e.mountOrdinal } : {}),
      staticSegments: e.pattern.split('/').filter(Boolean),
      params: [],
      isWildcard: e.pattern.includes('*'),
      allowHeader: e.method,
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
        stages: [
          ...e.middlewares.map((fn, idx) => toStageIR(fn, idx)),
          (() => {
            const handlerEffects = classifyStageEffects(e.handler as unknown as Middleware);
            const rawName = (e.handler as { name?: string }).name;
            return {
              kind: StageKind.HANDLER,
              name: rawName !== undefined && rawName.length > 0 ? rawName : 'handler',
              fn: e.handler as unknown as Middleware,
              ...(handlerEffects !== 0 ? { effects: handlerEffects } : {}),
            };
          })(),
        ],
    }));
  };

  const compileMatcher = (compiled = compileRoutes()): CompiledMatcher => ({
    match(method, path) {
      for (const route of compiled) {
        if (route.method !== method) continue;
        const params = matchSimplePattern(route.pattern, path, caseSensitive, strict);
        if (params !== null) return { route, params };
      }
      return null;
    },
    findAllowed(path) {
      const allowed: HttpMethod[] = [];
      for (const route of compiled) {
        if (matchSimplePattern(route.pattern, path, caseSensitive, strict) !== null && !allowed.includes(route.method)) {
          allowed.push(route.method);
        }
      }
      return { allowed, allowHeader: allowed.join(', ') };
    },
  });

  const router: CompilableTestRouter = {
    get(p, ...r) {
      register('GET', p, r);
      return this;
    },
    post(p, ...r) {
      register('POST', p, r);
      return this;
    },
    put(p, ...r) {
      register('PUT', p, r);
      return this;
    },
    delete(p, ...r) {
      register('DELETE', p, r);
      return this;
    },
    patch(p, ...r) {
      register('PATCH', p, r);
      return this;
    },
    query(p, ...r) {
      register('QUERY', p, r);
      return this;
    },
    head(p, ...r) {
      register('HEAD', p, r);
      return this;
    },
    options(p, ...r) {
      register('OPTIONS', p, r);
      return this;
    },
    all(p, ...r) {
      for (const m of HTTP_METHODS) register(m, p, r);
      return this;
    },
    route(m, p, ...r) {
      register(m, p, r);
      return this;
    },
    use(mw) {
      routerMws.push(mw);
      return this;
    },
    redirect(from, to, status = 302) {
      register('GET', from, [(ctx) => ctx.redirect(to, status)]);
      return this;
    },
    routes() {
      const matcher = compileMatcher(compileRoutes());
      return async (ctx: Context, next: () => Promise<void>) => {
        const hit = matcher.match(ctx.method, ctx.path);
        if (hit === null) return next();
        (ctx as { params: Record<string, string> }).params = hit.params;
        for (const s of hit.route.stages) {
          if (s.kind === StageKind.HANDLER) {
            await (s.fn as (c: Context) => unknown)(ctx);
          }
        }
        return RESOLVED_PROMISE;
      };
    },
    match(method, path): RouteMatch | null {
      const hit = compileMatcher(compileRoutes()).match(method, path);
      if (hit === null) return null;
      return {
        handler: hit.route.handler as unknown as RouteHandler,
        params: hit.params,
        middleware: [],
        routeId: hit.route.id,
        routePattern: hit.route.pattern,
      };
    },
    mount(mountPath, child) {
      const prefixes = Array.isArray(mountPath) ? mountPath : [mountPath];
      for (const p of prefixes) {
        const ord = nextOrdinal++;
        const normP = p === '/' ? '' : p;
        for (const childRoute of child.compileRoutes()) {
          const fullPattern = `${normP}${childRoute.pattern === '/' && normP ? '' : childRoute.pattern}` || '/';
          entries.push({
            id: nextId++,
            method: childRoute.method,
            pattern: fullPattern,
            handler: childRoute.handler as unknown as RouteHandler,
            middlewares: childRoute.stages.filter((s) => s.kind !== StageKind.HANDLER).map((s) => s.fn),
            mountPrefix: p,
            mountOrdinal: ord,
            autoHead: childRoute.autoHead,
          });
        }
      }
      return this;
    },
    seal() {
      sealed = true;
      return this;
    },
    get isSealed() {
      return sealed;
    },
    compileRoutes,
    compileMatcher,
  };

  Object.defineProperty(router, INSPECT_PROVIDER, {
    configurable: true,
    value: () => ({
      schema: 'nextrush.router.v1',
      data: {
        prefix,
        caseSensitive,
        strict,
        decode: options.decode ?? true,
        routes: entries.map((e) => ({
          method: e.method,
          path: e.pattern,
          state: 'declared' as const,
          middleware: e.middlewares,
        })),
      },
    }),
  });

  return router;
}
