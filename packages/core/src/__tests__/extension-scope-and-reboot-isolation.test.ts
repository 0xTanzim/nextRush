import { appFetch } from './_shared/test-fetch';
import * as fc from 'fast-check';
import { HTTP_METHODS } from '@nextrush/http-codec/http';
import {
  INSPECT_PROVIDER,
  ROUTE_METADATA,
  ROUTER_SEAL_CONTROL_KEY,
  StageKind,
  classifyStageEffects,
  toStageIR,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  HttpMethod,
  Middleware,
  ParamDescriptorIR,
  RouteEntry,
  RouteHandler,
  RouteMatch,
  RouteMetadata,
  Router,
  RouterOptions,
} from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it } from 'vitest';
import { createApp, type Application } from '../application';
import { createRestartableApp } from '../restartable';
import { createPlanBuilder } from '../compiler/plan-builder';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

const EMPTY_STACK: GlobalStackStages = Object.freeze({
  guardPreStages: Object.freeze([]),
  rootPreStages: Object.freeze([]),
  postStages: Object.freeze([]),
  fallbackStages: Object.freeze([]),
});

function makeBaseIr(routes: CompiledRouteIR[]): CompiledAppIR {
  return {
    irSchemaVersion: 2,
    routes,
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
  };
}

function makePlanRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler: Middleware = (ctx) => {
    ctx.status = 200;
  };
  return {
    id: 2,
    method: 'GET',
    pattern: '/items',
    staticSegments: ['items'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET',
    caps: 0 as CompiledRouteIR['caps'],
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    autoHead: false,
    ...overrides,
  };
}

function normalizePath(path: string, prefix: string, strict: boolean): string {
  let joined = prefix;
  if (joined.endsWith('/') && path.startsWith('/')) joined = joined.slice(0, -1);
  let normalized = joined + path;
  if (normalized.includes('//')) normalized = normalized.replace(/\/+/g, '/');
  if (!strict && normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function parseParams(pattern: string): ParamDescriptorIR[] {
  const segs = pattern === '/' ? [] : pattern.slice(1).split('/');
  const params: ParamDescriptorIR[] = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i]!;
    if (!seg.startsWith(':')) continue;
    const lt = seg.indexOf('<');
    if (lt === -1 || !seg.endsWith('>')) {
      params.push({ name: seg.slice(1), segmentIndex: i });
      continue;
    }
    const name = seg.slice(1, lt);
    const raw = seg.slice(lt + 1, -1);
    if (raw === 'int') {
      params.push({ name, segmentIndex: i, constraint: { kind: 'int', raw: 'int' } });
    } else if (raw === 'uuid') {
      params.push({ name, segmentIndex: i, constraint: { kind: 'uuid', raw: 'uuid' } });
    } else {
      params.push({ name, segmentIndex: i, constraint: { kind: 'slug', raw } });
    }
  }
  return params;
}

function matchPattern(
  pattern: string,
  reqPath: string,
  strict: boolean
): Record<string, string> | null {
  let clean = reqPath.replace(/\/{2,}/g, '/') || '/';
  if (!strict && clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
  const pat = !strict && pattern.length > 1 && pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  if (pat === clean) return Object.create(null) as Record<string, string>;
  const patSegs = pat === '/' ? [] : pat.slice(1).split('/');
  const pathSegs = clean === '/' ? [] : clean.slice(1).split('/');
  if (patSegs.length !== pathSegs.length) return null;
  const params = Object.create(null) as Record<string, string>;
  for (let i = 0; i < patSegs.length; i++) {
    const p = patSegs[i]!;
    const v = pathSegs[i]!;
    if (p.startsWith(':')) {
      const lt = p.indexOf('<');
      if (lt !== -1 && p.endsWith('>')) {
        const name = p.slice(1, lt);
        const constraint = p.slice(lt + 1, -1);
        if (constraint === 'int' && !/^\d+$/.test(v)) return null;
        params[name] = v;
      } else {
        params[p.slice(1)] = v;
      }
    } else if (p !== v) {
      return null;
    }
  }
  return params;
}

interface ReplayableTestRouter extends Router {
  reset(): void;
  mount(path: string | readonly string[], router: Router): this;
  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((group: ReplayableTestGroup) => void),
    callback?: (group: ReplayableTestGroup) => void
  ): this;
  seal(): this;
}

interface ReplayableTestGroup {
  get(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  post(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  put(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  delete(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  patch(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  query(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  head(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  options(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
  all(path: string, ...entries: RouteEntry[]): ReplayableTestGroup;
}

function createReplayableTestRouter(options: RouterOptions = {}): ReplayableTestRouter {
  const prefix = options.prefix ?? '';
  const strict = options.strict ?? false;
  const caseSensitive = options.caseSensitive ?? false;
  const decode = options.decode ?? true;
  let nextId = 2;
  let nextOrdinal = 0;
  let sealedExplicit = false;
  let mountSealPrefix: string | undefined;
  const sealOwners = new Set<object>();
  const mountOwners = new Map<object, Map<string, number>>();
  let appMountOwner: object | undefined;
  let activeGroupPrefix: string | undefined;
  const routerMws: Middleware[] = [];
  const mounts: { prefix: string; middlewareCount: number; childrenCount: number }[] = [];
  const groups: { prefix: string; middlewareCount: number }[] = [];

  interface Entry {
    id: number;
    method: HttpMethod;
    pattern: string;
    handler: RouteHandler;
    middlewares: Middleware[];
    metadata?: RouteMetadata;
    groupPrefix?: string;
    isAnyMethod?: boolean;
    mountPrefix?: string;
    mountOrdinal?: number;
    autoHead: boolean;
  }

  const entries: Entry[] = [];

  const assertMutable = (op: string): void => {
    if (mountSealPrefix !== undefined || mountOwners.size > 0) {
      throw new Error(`Cannot call ${op}: router sealed by mount`);
    }
    if (sealedExplicit || sealOwners.size > 0) {
      throw new Error(`Cannot call ${op}: router sealed`);
    }
  };

  const addEntry = (
    method: HttpMethod,
    rawPath: string,
    routeEntries: RouteEntry[],
    extraMw: Middleware[] = [],
    opts?: { isAnyMethod?: boolean; mountPrefix?: string; mountOrdinal?: number; autoHead?: boolean }
  ): void => {
    assertMutable(`${method} ${rawPath}`);
    const fullPattern = normalizePath(rawPath, prefix, strict);
    const mws: Middleware[] = [...extraMw];
    let mergedMeta: RouteMetadata | undefined;
    let handler: RouteHandler | undefined;
    for (let i = 0; i < routeEntries.length; i++) {
      const item = routeEntries[i]!;
      if (typeof item === 'object' && ROUTE_METADATA in item) {
        const contribution = (item as unknown as Record<symbol, RouteMetadata>)[ROUTE_METADATA]!;
        mergedMeta = mergedMeta === undefined ? { ...contribution } : { ...mergedMeta, ...contribution };
      } else if (i === routeEntries.length - 1) {
        handler = item as RouteHandler;
      } else {
        mws.push(item as Middleware);
      }
    }
    if (handler === undefined) throw new Error(`Missing handler for ${method} ${fullPattern}`);
    entries.push({
      id: nextId++,
      method,
      pattern: fullPattern,
      handler,
      middlewares: mws,
      ...(mergedMeta !== undefined ? { metadata: Object.freeze(mergedMeta) } : {}),
      ...(activeGroupPrefix !== undefined ? { groupPrefix: activeGroupPrefix } : {}),
      ...(opts?.isAnyMethod ? { isAnyMethod: true } : {}),
      ...(opts?.mountPrefix !== undefined ? { mountPrefix: opts.mountPrefix } : {}),
      ...(opts?.mountOrdinal !== undefined ? { mountOrdinal: opts.mountOrdinal } : {}),
      autoHead: opts?.autoHead ?? false,
    });
  };

  const compileRoutes = (): readonly CompiledRouteIR[] => {
    const explicitHead = new Set(entries.filter((e) => e.method === 'HEAD').map((e) => e.pattern));
    const queryAcceptByPath = new Map<string, readonly string[]>();
    for (const e of entries) {
      if (e.method === 'QUERY' && e.metadata?.acceptQuery !== undefined) {
        queryAcceptByPath.set(e.pattern, e.metadata.acceptQuery);
      }
    }
    const expanded: Entry[] = [];
    for (const e of entries) {
      expanded.push(e);
      if (e.method === 'GET' && !explicitHead.has(e.pattern)) {
        expanded.push({ ...e, id: e.id + 10_000, method: 'HEAD', autoHead: true });
      }
    }
    return expanded.map((e) => {
      const acceptQuery = queryAcceptByPath.get(e.pattern);
      const params = parseParams(e.pattern);
      const rawSegs = e.pattern === '/' ? [] : e.pattern.slice(1).split('/');
      const staticSegments = rawSegs.map((s) => (s.startsWith(':') || s === '*' ? null : s));
      const allMw = [...routerMws, ...e.middlewares];
      const handlerEffects = classifyStageEffects(e.handler as unknown as Middleware);
      return {
        id: e.id,
        method: e.method,
        pattern: e.pattern,
        staticSegments,
        params,
        isWildcard: e.pattern.includes('*'),
        allowHeader: e.method,
        caps: 0 as CompiledRouteIR['caps'],
        executionTier: 'route-first-lean' as const,
        stages: [
          ...allMw.map((fn, idx) => toStageIR(fn, idx)),
          {
            kind: StageKind.HANDLER,
            name: e.handler.name || 'handler',
            fn: e.handler as unknown as Middleware,
            ...(handlerEffects !== 0 ? { effects: handlerEffects } : {}),
          },
        ],
        handler: e.handler as unknown as Middleware,
        autoHead: e.autoHead,
        ...(e.metadata !== undefined ? { metadata: e.metadata } : {}),
        ...(acceptQuery !== undefined ? { acceptQuery } : {}),
        ...(e.groupPrefix !== undefined ? { groupPrefix: e.groupPrefix } : {}),
        ...(e.isAnyMethod ? { isAnyMethod: true } : {}),
        ...(e.mountPrefix !== undefined ? { mountPrefix: e.mountPrefix } : {}),
        ...(e.mountOrdinal !== undefined ? { mountOrdinal: e.mountOrdinal } : {}),
      };
    });
  };

  const compileMatcher = (compiled = compileRoutes()): CompiledMatcher => ({
    match(method, path) {
      for (const route of compiled) {
        if (route.method !== method) continue;
        const params = matchPattern(route.pattern, path, strict);
        if (params !== null) return { route, params };
      }
      return null;
    },
    findAllowed(path) {
      const allowed: HttpMethod[] = [];
      for (const route of compiled) {
        if (matchPattern(route.pattern, path, strict) !== null && !allowed.includes(route.method)) {
          allowed.push(route.method);
        }
      }
      return { allowed, allowHeader: allowed.join(', ') };
    },
  });

  const router: ReplayableTestRouter = {
    get(p, ...r) { addEntry('GET', p, r); return this; },
    post(p, ...r) { addEntry('POST', p, r); return this; },
    put(p, ...r) { addEntry('PUT', p, r); return this; },
    delete(p, ...r) { addEntry('DELETE', p, r); return this; },
    patch(p, ...r) { addEntry('PATCH', p, r); return this; },
    query(p, ...r) { addEntry('QUERY', p, r); return this; },
    head(p, ...r) { addEntry('HEAD', p, r); return this; },
    options(p, ...r) { addEntry('OPTIONS', p, r); return this; },
    all(p, ...r) {
      for (const m of HTTP_METHODS) addEntry(m, p, r, [], { isAnyMethod: true });
      return this;
    },
    route(m, p, ...r) { addEntry(m, p, r); return this; },
    redirect(from, to, status = 302) {
      addEntry('GET', from, [(ctx) => ctx.redirect(to, status)]);
      return this;
    },
    use(mw) {
      assertMutable('router.use()');
      routerMws.push(mw);
      return this;
    },
    mount(mountPath, child) {
      assertMutable('router.mount()');
      const prefixes = Array.isArray(mountPath) ? mountPath : [mountPath];
      for (const p of prefixes) {
        const display = p === '/' ? '/' : p;
        const normP = p === '/' ? '' : p;
        const ord = nextOrdinal++;
        const childRoutes = child.compileRoutes();
        mounts.push({ prefix: display, middlewareCount: 0, childrenCount: childRoutes.length });
        const childControl = (child as unknown as Record<symbol, unknown>)[ROUTER_SEAL_CONTROL_KEY] as
          | (() => { claimForMount(pref: string, op?: string, owner?: object): void })
          | undefined;
        if (appMountOwner === undefined && typeof childControl === 'function') {
          childControl.call(child).claimForMount(display, 'router.mount()');
        }
        for (const r of childRoutes) {
          if (r.autoHead) continue;
          const fullPattern = `${normP}${r.pattern === '/' && normP ? '' : r.pattern}` || '/';
          const childMws = r.stages.filter((s) => s.kind !== StageKind.HANDLER).map((s) => s.fn);
          addEntry(
            r.method,
            fullPattern,
            [
              ...(r.metadata !== undefined ? [{ [ROUTE_METADATA]: r.metadata } as RouteEntry] : []),
              ...childMws,
              r.handler,
            ],
            [],
            { mountPrefix: display, mountOrdinal: ord, isAnyMethod: r.isAnyMethod }
          );
        }
      }
      return this;
    },
    group(groupPath, middlewareOrCallback, callback) {
      assertMutable('router.group()');
      const mw = Array.isArray(middlewareOrCallback) ? middlewareOrCallback : [];
      const cb = typeof middlewareOrCallback === 'function' ? middlewareOrCallback : callback!;
      const normGroup = normalizePath(groupPath, prefix, strict);
      groups.push({ prefix: normGroup, middlewareCount: mw.length });
      const prev = activeGroupPrefix;
      activeGroupPrefix = normGroup;
      const makeVerb = (m: HttpMethod) => (sub: string, ...r: RouteEntry[]): ReplayableTestGroup => {
        const joined = sub === '/' || sub === ''
          ? normGroup
          : `${normGroup.endsWith('/') ? normGroup.slice(0, -1) : normGroup}${sub.startsWith('/') ? sub : `/${sub}`}`;
        const localJoined = prefix && prefix !== '/' && joined.startsWith(prefix)
          ? joined.slice(prefix.length) || '/'
          : joined;
        addEntry(m, localJoined, r, mw);
        return grp;
      };
      const grp: ReplayableTestGroup = {
        get: makeVerb('GET'),
        post: makeVerb('POST'),
        put: makeVerb('PUT'),
        delete: makeVerb('DELETE'),
        patch: makeVerb('PATCH'),
        query: makeVerb('QUERY'),
        head: makeVerb('HEAD'),
        options: makeVerb('OPTIONS'),
        all: (sub, ...r) => {
          const joined = sub === '/' || sub === ''
            ? normGroup
            : `${normGroup.endsWith('/') ? normGroup.slice(0, -1) : normGroup}${sub.startsWith('/') ? sub : `/${sub}`}`;
          const localJoined = prefix && prefix !== '/' && joined.startsWith(prefix)
            ? joined.slice(prefix.length) || '/'
            : joined;
          for (const m of HTTP_METHODS) addEntry(m, localJoined, r, mw, { isAnyMethod: true });
          return grp;
        },
      };
      try {
        cb(grp);
      } finally {
        activeGroupPrefix = prev;
      }
      return this;
    },
    routes() {
      const matcher = compileMatcher(compileRoutes());
      return async (ctx: Context, next: () => Promise<void>) => {
        const hit = matcher.match(ctx.method, ctx.path);
        if (hit === null) return next();
        (ctx as { params: Record<string, string> }).params = hit.params;
        for (const s of hit.route.stages) {
          if (s.kind === StageKind.HANDLER) await (s.fn as (c: Context) => unknown)(ctx);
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
    reset() {
      assertMutable('router.reset()');
      entries.length = 0;
      routerMws.length = 0;
      mounts.length = 0;
      groups.length = 0;
      nextId = 2;
      nextOrdinal = 0;
    },
    seal() {
      sealedExplicit = true;
      return this;
    },
    get isSealed() {
      return sealedExplicit || sealOwners.size > 0 || mountSealPrefix !== undefined || mountOwners.size > 0;
    },
    compileRoutes,
    compileMatcher,
  };

  Object.defineProperty(router, ROUTER_SEAL_CONTROL_KEY, {
    value: () => ({
      seal: (owner?: object) => {
        if (owner !== undefined) sealOwners.add(owner);
        else sealedExplicit = true;
      },
      unseal: (owner?: object) => {
        if (owner !== undefined) {
          sealOwners.delete(owner);
          mountOwners.delete(owner);
        } else {
          sealedExplicit = false;
          mountSealPrefix = undefined;
          sealOwners.clear();
          mountOwners.clear();
        }
      },
      claimForMount: (p: string, _op?: string, owner?: object) => {
        if (owner !== undefined) {
          const map = mountOwners.get(owner) ?? new Map<string, number>();
          map.set(p, (map.get(p) ?? 0) + 1);
          mountOwners.set(owner, map);
        } else {
          mountSealPrefix = p;
        }
      },
      unclaimMount: (owner: object, p: string) => {
        const map = mountOwners.get(owner);
        if (!map) return;
        const n = map.get(p);
        if (n === undefined) return;
        if (n > 1) map.set(p, n - 1);
        else map.delete(p);
        if (map.size === 0) mountOwners.delete(owner);
      },
      withMountOwner: <T>(owner: object, fn: () => T): T => {
        const prev = appMountOwner;
        appMountOwner = owner;
        try {
          return fn();
        } finally {
          appMountOwner = prev;
        }
      },
    }),
  });

  Object.defineProperty(router, INSPECT_PROVIDER, {
    value: () => ({
      providerId: 'nextrush.router',
      pkg: '@nextrush/router',
      version: '5.0.0',
      state: 'declared',
      data: {
        prefix,
        caseSensitive,
        strict,
        decode,
        routerMiddleware: routerMws.slice(),
        mounts: mounts.slice(),
        groups: groups.slice(),
        routes: compileRoutes(),
      },
    }),
  });

  return router;
}

describe('extension setup scope isolates onClose ownership and rollback', () => {
  it('exposes _bootSetupScopes stack and derives _activeBootExtensionName as a read-only getter', async () => {
    const app = createApp();
    let seenScopeCount = -1;
    let derivedDuringSetup: string | null = null;
    let assignThrew = false;

    app.extend({
      name: 'scope-inspector',
      setup: ({ app: host }) => {
        const internal = host as unknown as {
          _bootSetupScopes: unknown[];
          _activeBootExtensionName: string | null;
        };
        seenScopeCount = internal._bootSetupScopes.length;
        derivedDuringSetup = internal._activeBootExtensionName;
        try {
          internal._activeBootExtensionName = 'spoofed';
        } catch {
          assignThrew = true;
        }
      },
    });

    await app.ready();
    expect(seenScopeCount).toBe(1);
    expect(derivedDuringSetup).toBe('scope-inspector');
    expect(assignThrew).toBe(true);
    expect((app as unknown as { _bootSetupScopes: unknown[] })._bootSetupScopes).toEqual([]);
    await app.close();
  });

  it('rolls back only failed extension hooks while preserving pre-boot user hooks and handling duplicate hook refs', async () => {
    const events: string[] = [];
    const app = createApp();
    let attempt = 0;

    app.onClose(() => {
      events.push('user-pre-boot');
    });

    const sharedHook = () => {
      events.push('shared');
    };

    app.extend({
      name: 'ext-a',
      setup: ({ app: host }) => {
        const a = host as unknown as Application;
        a.onClose(sharedHook);
        a.onClose(() => {
          events.push(`ext-a-h2-${String(attempt)}`);
        });
      },
      destroy: () => {
        events.push(`ext-a-destroy-${String(attempt)}`);
      },
    });

    app.extend({
      name: 'ext-b',
      needs: ['ext-a'],
      setup: async ({ app: host }) => {
        attempt++;
        const a = host as unknown as Application;
        a.onClose(sharedHook);
        await Promise.resolve();
        a.onClose(() => {
          events.push(`ext-b-h2-${String(attempt)}`);
        });
        a.onClose(sharedHook);
        if (attempt === 1) {
          throw new Error('ext-b-setup-boom');
        }
      },
      destroy: () => {
        events.push(`ext-b-destroy-${String(attempt)}`);
      },
    });

    await expect(app.ready()).rejects.toThrow('ext-b-setup-boom');
    expect(events).toEqual([
      'shared',
      'ext-b-h2-1',
      'shared',
      'ext-a-destroy-1',
      'ext-a-h2-1',
      'shared',
    ]);

    events.length = 0;
    await app.ready();
    await app.close();

    expect(events).toEqual([
      'ext-b-destroy-2',
      'shared',
      'ext-b-h2-2',
      'shared',
      'ext-a-destroy-2',
      'ext-a-h2-2',
      'shared',
      'user-pre-boot',
    ]);
  });

  it('maintains exact LIFO rollback and user-hook preservation across arbitrary extension registration layouts', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 4 }),
        async (userHookCount, hookCounts, rawFailIdx) => {
          const failIdx = rawFailIdx % hookCounts.length;
          const rolledBack: string[] = [];
          const app = createApp();
          let shouldFail = true;

          for (let u = 0; u < userHookCount; u++) {
            app.onClose(() => {
              rolledBack.push(`user-${String(u)}`);
            });
          }

          const expectedRollback: string[] = [];
          for (let i = 0; i <= failIdx; i++) {
            const name = `ext-${String(i)}`;
            const count = hookCounts[i]!;
            const isFail = i === failIdx;
            if (isFail) {
              for (let h = count - 1; h >= 0; h--) expectedRollback.push(`${name}:h${String(h)}`);
            }
            app.extend({
              name,
              setup: async ({ app: host }) => {
                const a = host as unknown as Application;
                for (let h = 0; h < count; h++) {
                  if (h === 1) await Promise.resolve();
                  a.onClose(() => {
                    rolledBack.push(`${name}:h${String(h)}`);
                  });
                }
                if (isFail && shouldFail) {
                  shouldFail = false;
                  throw new Error(`boom-${name}`);
                }
              },
            });
          }
          for (let i = failIdx - 1; i >= 0; i--) {
            const name = `ext-${String(i)}`;
            const count = hookCounts[i]!;
            for (let h = count - 1; h >= 0; h--) expectedRollback.push(`${name}:h${String(h)}`);
          }

          await expect(app.ready()).rejects.toThrow(`boom-ext-${String(failIdx)}`);
          expect(rolledBack).toEqual(expectedRollback);

          const closeEvents: string[] = [];
          for (let i = 0; i < userHookCount; i++) {
            expect(rolledBack).not.toContain(`user-${String(i)}`);
          }
          app.onClose(() => {
            closeEvents.push('after-retry');
          });
          await app.ready();
          await app.close();
          expect(closeEvents).toEqual(['after-retry']);
        }
      ),
      { numRuns: 25, seed: 2026 }
    );
  });

  it('rejects late onClose registration from a stale suspended setup after close() clears boot scopes', async () => {
    let signalSetupStarted!: () => void;
    const setupStarted = new Promise<void>((resolve) => {
      signalSetupStarted = resolve;
    });
    let releaseSetup!: () => void;
    const setupGate = new Promise<void>((resolve) => {
      releaseSetup = resolve;
    });
    const lateHook = () => undefined;
    let onCloseError: unknown;

    const app = createApp();
    app.extend({
      name: 'stale-late-onclose',
      setup: async ({ app: host }) => {
        signalSetupStarted();
        await setupGate;
        try {
          (host as unknown as Application).onClose(lateHook);
        } catch (err) {
          onCloseError = err;
        }
      },
    });

    const readyPromise = app.ready().catch((err: unknown) => err);
    await setupStarted;
    await app.close();

    releaseSetup();
    const readyResult = await readyPromise;

    const internal = app as unknown as { teardownRegistrations: unknown[] };
    expect(internal.teardownRegistrations).toHaveLength(0);
    expect(onCloseError).toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
    expect(readyResult).toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
  });

  it('allows normal user onClose registration after a completed close() when no boot is suspended', async () => {
    const events: string[] = [];
    const app = createRestartableApp();
    app.extend({
      name: 'healthy-ext',
      setup: () => undefined,
    });

    await app.ready();
    await app.close();

    app.onClose(() => {
      events.push('reboot-user-hook');
    });
    await app.ready();
    await app.close();

    expect(events).toEqual(['reboot-user-hook']);
  });

  it('rejects stale Boot #1 onClose even after healthy Boot #2 completes while allowing healthy user onClose', async () => {
    let signalFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      signalFirstStarted = resolve;
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    let calls = 0;
    let lateOnCloseError: unknown;
    const executedHooks: string[] = [];

    const app = createRestartableApp();
    app.extend({
      name: 'concurrent-reboot-ext',
      setup: async ({ app: host }) => {
        const myCall = ++calls;
        if (myCall === 1) {
          signalFirstStarted();
          await firstGate;
          try {
            (host as unknown as Application).onClose(() => {
              executedHooks.push('stale-boot1-hook');
            });
          } catch (err) {
            lateOnCloseError = err;
          }
        }
      },
    });

    const boot1 = app.ready().catch((err: unknown) => err);
    await firstStarted;
    await app.close();

    await app.ready();
    app.onClose(() => {
      executedHooks.push('healthy-boot2-user-hook');
    });

    releaseFirst();
    const boot1Result = await boot1;

    expect(lateOnCloseError).toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });
    expect(boot1Result).toMatchObject({ code: 'APP_CLOSED_DURING_BOOT' });

    await app.close();
    expect(executedHooks).toEqual(['healthy-boot2-user-hook']);
  });
});

describe('plan builder clones symbol keys and isolates Map/Set/Date/RegExp metadata', () => {
  it('preserves own enumerable symbol-keyed metadata and freezes cloned Map, Set, Date, and RegExp containers', () => {
    const sym = Symbol('routeTag');
    const nestedObj = { level: 1 };
    const origMap = new Map<string, unknown>([
      ['role', 'admin'],
      ['nested', nestedObj],
    ]);
    const origSet = new Set<unknown>(['read', nestedObj]);
    const origDate = new Date(1_700_000_000_000);
    const origRegex = /abc/gi;
    origRegex.lastIndex = 2;

    const meta = {
      [sym]: { marker: 'keep-me' },
      map: origMap,
      set: origSet,
      date: origDate,
      regex: origRegex,
    };

    const sealed = createPlanBuilder(
      makeBaseIr([makePlanRoute({ metadata: meta as unknown as RouteMetadata })]),
      EMPTY_STACK
    ).seal();

    const sealedMeta = sealed.ir.routes[0]!.metadata as unknown as Record<PropertyKey, unknown>;
    expect(sealedMeta[sym]).toEqual({ marker: 'keep-me' });

    const sealedMap = sealedMeta.map as Map<string, unknown>;
    const sealedSet = sealedMeta.set as Set<unknown>;
    const sealedDate = sealedMeta.date as Date;
    const sealedRegex = sealedMeta.regex as RegExp;

    expect(sealedMap).toBeInstanceOf(Map);
    expect(sealedSet).toBeInstanceOf(Set);
    expect(sealedDate).toBeInstanceOf(Date);
    expect(sealedRegex).toBeInstanceOf(RegExp);

    origMap.set('x', 'pwned');
    origMap.delete('role');
    nestedObj.level = 999;
    origSet.add('pwned');
    origDate.setTime(0);
    origRegex.lastIndex = 0;

    expect(sealedMap.has('x')).toBe(false);
    expect(sealedMap.get('role')).toBe('admin');
    expect((sealedMap.get('nested') as { level: number }).level).toBe(1);
    expect(sealedSet.has('pwned')).toBe(false);
    expect(sealedSet.has('read')).toBe(true);
    expect(sealedDate.getTime()).toBe(1_700_000_000_000);
    expect(sealedRegex.lastIndex).toBe(2);

    expect(() => sealedMap.set('mut', 'fail')).toThrow(TypeError);
    expect(() => sealedMap.delete('role')).toThrow(TypeError);
    expect(() => sealedMap.clear()).toThrow(TypeError);
    expect(() => sealedSet.add('mut')).toThrow(TypeError);
    expect(() => sealedSet.delete('read')).toThrow(TypeError);
    expect(() => sealedSet.clear()).toThrow(TypeError);
    expect(Object.isFrozen(sealedMap)).toBe(true);
    expect(Object.isFrozen(sealedSet)).toBe(true);
    expect(Object.isFrozen(sealedDate)).toBe(true);
    expect(Object.isFrozen(sealedRegex)).toBe(true);
    expect(Object.isFrozen(sealedMeta[sym])).toBe(true);
  });

  it('rejects hostile symbol-keyed getters, cyclic symbol links, and excessive nesting depth', () => {
    const hostileSym = Symbol('hostile');
    const hostileMeta: Record<PropertyKey, unknown> = {};
    Object.defineProperty(hostileMeta, hostileSym, {
      enumerable: true,
      get: () => {
        throw new Error('boom');
      },
    });
    expect(() =>
      createPlanBuilder(
        makeBaseIr([makePlanRoute({ metadata: hostileMeta as unknown as RouteMetadata })]),
        EMPTY_STACK
      ).seal()
    ).toThrow(/IR-INV-08/);

    const cycSym = Symbol('cyc');
    const cyclicMeta: Record<PropertyKey, unknown> = {};
    cyclicMeta[cycSym] = cyclicMeta;
    expect(() =>
      createPlanBuilder(
        makeBaseIr([makePlanRoute({ metadata: cyclicMeta as unknown as RouteMetadata })]),
        EMPTY_STACK
      ).seal()
    ).toThrow(/IR-INV-11/);

    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 80; i++) {
      deep = { child: deep };
    }
    expect(() =>
      createPlanBuilder(
        makeBaseIr([makePlanRoute({ metadata: deep as unknown as RouteMetadata })]),
        EMPTY_STACK
      ).seal()
    ).toThrow(/IR-INV-08/);
  });
});

describe('healthy close and reboot preserve constrained, metadata, all, group, prefixed, and mounted routes', () => {
  it('reboots cleanly after close when an extension adds a route on a router with constrained, metadata, all, group, prefix, and mounted routes', async () => {
    const rootRouter = createReplayableTestRouter({ prefix: '/api' });
    const subRouter = createReplayableTestRouter();
    subRouter.get('/ping', (ctx) => ctx.json({ sub: 'pong' }));

    const app = createRestartableApp({ router: rootRouter });

    app.get(
      '/users/:id<int>',
      { [ROUTE_METADATA]: { summary: 'Get user', tags: ['users'] } } as RouteEntry,
      (ctx) => ctx.json({ id: ctx.params.id })
    );
    app.all('/any', (ctx) => ctx.json({ method: ctx.method, any: true }));
    app.query(
      '/search',
      { [ROUTE_METADATA]: { acceptQuery: ['application/json'] } } as RouteEntry,
      (ctx) => ctx.json({ searched: true })
    );
    rootRouter.group('/v2', [], (g) => {
      g.get('/info', { [ROUTE_METADATA]: { summary: 'Info' } } as RouteEntry, (ctx) =>
        ctx.json({ group: 'v2' })
      );
    });
    app.route('/v1', subRouter as never);

    let extRuns = 0;
    let registerExtRoute = true;
    app.extend({
      name: 'boot-route-ext',
      setup: ({ app: host }) => {
        extRuns++;
        if (registerExtRoute) {
          (host as unknown as Application).get('/ext', (ctx) => ctx.json({ ext: extRuns }));
        }
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/users/42'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/users/not-an-int'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/api/any', { method: 'PUT' }))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/v2/info'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/ping'))).status).toBe(200);
    const extFirst = await appFetch(app, new Request('http://localhost/api/ext'));
    expect(extFirst.status).toBe(200);
    expect(await extFirst.json()).toEqual({ ext: 1 });

    await app.close();

    // 2nd boot without re-registering extension route proves boot route was removed and pre-boot routes preserved.
    registerExtRoute = false;
    await app.ready();

    expect((await appFetch(app, new Request('http://localhost/api/ext'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/api/users/7'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/users/abc'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/api/any', { method: 'PATCH' }))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/v2/info'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/ping'))).status).toBe(200);

    const routesAfter = rootRouter.compileRoutes();
    const userRoute = routesAfter.find((r) => r.method === 'GET' && r.pattern === '/api/users/:id<int>');
    expect(userRoute?.metadata).toEqual({ summary: 'Get user', tags: ['users'] });
    expect(userRoute?.params[0]?.constraint).toEqual({ kind: 'int', raw: 'int' });
    const anyRoute = routesAfter.find((r) => r.method === 'PUT' && r.pattern === '/api/any');
    expect(anyRoute?.isAnyMethod).toBe(true);
    const groupRoute = routesAfter.find((r) => r.method === 'GET' && r.pattern === '/api/v2/info');
    expect(groupRoute?.groupPrefix).toBe('/api/v2');
    expect(groupRoute?.metadata).toEqual({ summary: 'Info' });
    const queryRoute = routesAfter.find((r) => r.method === 'QUERY' && r.pattern === '/api/search');
    expect(queryRoute?.acceptQuery).toEqual(['application/json']);

    await app.close();
  });

  it('reboots cleanly after close when an unprefixed router has pre-boot baked mount plus constrained/metadata/all routes', async () => {
    const rootRouter = createReplayableTestRouter();
    const subRouter = createReplayableTestRouter();
    subRouter.get('/health', (ctx) => ctx.json({ ok: true }));
    const app = createRestartableApp({ router: rootRouter });

    app.get('/users/:id<int>', (ctx) => ctx.json({ id: ctx.params.id }));
    app.all('/any', (ctx) => ctx.json({ method: ctx.method }));
    app.route('/v1', subRouter as never);
    let registerExt = true;
    app.extend({
      name: 'boot-ext',
      setup: ({ app: host }) => {
        if (registerExt) {
          (host as unknown as Application).get('/ext', (ctx) => ctx.json({ ext: true }));
        }
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/ext'))).status).toBe(200);
    await app.close();

    registerExt = false;
    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/users/99'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/users/bad'))).status).toBe(404);
    expect((await appFetch(app, new Request('http://localhost/any', { method: 'DELETE' }))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/ext'))).status).toBe(404);
    await app.close();
  });

  it('reboots cleanly after close when a deferred baked mount inside setup is used alongside pre-boot routes', async () => {
    const rootRouter = createReplayableTestRouter();
    const subRouter = createReplayableTestRouter();
    subRouter.get('/health', (ctx) => ctx.json({ ok: true }));
    const app = createRestartableApp({ router: rootRouter });

    app.get(
      '/users/:id<int>',
      { [ROUTE_METADATA]: { summary: 'Get user' } } as RouteEntry,
      (ctx) => ctx.json({ id: ctx.params.id })
    );
    let registerMount = true;
    app.extend({
      name: 'deferred-mount-ext',
      setup: ({ app: host }) => {
        if (registerMount) {
          (host as unknown as Application).route('/v1', subRouter as never);
        }
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(200);
    await app.close();

    registerMount = false;
    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/users/99'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/v1/health'))).status).toBe(404);
    await app.close();
  });

  it('does not poison healthy close when constrained, metadata, all, and prefixed routes have zero boot delta', async () => {
    const rootRouter = createReplayableTestRouter({ prefix: '/api' });
    const app = createRestartableApp({ router: rootRouter });
    app.get(
      '/users/:id<int>',
      { [ROUTE_METADATA]: { summary: 'Get user' } } as RouteEntry,
      (ctx) => ctx.json({ id: ctx.params.id })
    );
    app.all('/ping', (ctx) => ctx.json({ ok: true }));

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/users/12'))).status).toBe(200);
    await app.close();

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/api/users/12'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/api/ping', { method: 'POST' }))).status).toBe(200);
    await app.close();
  });

  it('still poisons failed boot residue on a non-resettable router', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.extend({
      name: 'adds-route-then-fails',
      setup: ({ app: host }) => {
        (host as unknown as Application).get('/leaked', (ctx) => ctx.json({ leaked: true }));
        throw new Error('failed-boot');
      },
    });

    await expect(app.ready()).rejects.toThrow('failed-boot');
    await expect(app.ready()).rejects.toMatchObject({ code: 'NR_CORE_BOOT_ROLLBACK_RESIDUE' });
  });

  it('replays app.all() with per-method cloned metadata objects without poisoning reboot', async () => {
    const rootRouter = createReplayableTestRouter();
    const origCompileRoutes = rootRouter.compileRoutes.bind(rootRouter);
    rootRouter.compileRoutes = () =>
      origCompileRoutes().map((r) =>
        r.isAnyMethod && r.metadata !== undefined
          ? { ...r, metadata: Object.freeze({ ...r.metadata }) }
          : r
      );

    const app = createRestartableApp({ router: rootRouter });
    app.all(
      '/meta-all',
      { [ROUTE_METADATA]: { summary: 'All meta', tags: ['v1'] } } as RouteEntry,
      (ctx) => ctx.json({ ok: true })
    );
    app.extend({
      name: 'adds-ext-route',
      setup: ({ app: host }) => {
        (host as unknown as Application).get('/ext', (ctx) => ctx.json({ ext: true }));
      },
    });

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/meta-all'))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/ext'))).status).toBe(200);
    await app.close();

    await app.ready();
    expect((await appFetch(app, new Request('http://localhost/meta-all', { method: 'POST' }))).status).toBe(200);
    expect((await appFetch(app, new Request('http://localhost/ext'))).status).toBe(404);
    await app.close();
  });

  it('freezes Date mutators in SealedPlan metadata so Date.setTime() throws instead of mutating', async () => {
    const app = createApp({ router: createReplayableTestRouter() });
    const d = new Date(1_700_000_000_000);
    app.get(
      '/date-meta',
      { [ROUTE_METADATA]: { createdAt: d } } as RouteEntry,
      (ctx) => ctx.json({ ok: true })
    );
    await app.ready();
    const compiled = app.compile();
    const route = compiled.ir.routes.find((r) => r.pattern === '/date-meta');
    const sealedDate = (route?.metadata as { createdAt?: Date } | undefined)?.createdAt;
    expect(sealedDate).toBeInstanceOf(Date);
    expect(() => sealedDate!.setTime(0)).toThrow(TypeError);
    expect(sealedDate!.getTime()).toBe(1_700_000_000_000);
    await app.close();
  });
});
