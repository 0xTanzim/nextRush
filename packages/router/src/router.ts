import {
  HTTP_METHODS,
  INSPECT_PROVIDER,
  type AXFragment,
  type CompiledMatcher,
  type CompiledRouteIR,
  type HttpMethod,
  type Middleware,
  type RouteDefinition,
  type RouteEntry,
  type RouteMatch,
  type RouterOptions,
} from '@nextrush/types';
import { buildCompiledRoutes, createCompiledMatcher } from './compiled-matcher';
import {
  captureSourceOrigin,
  type RouteGroupRecord,
  type RouteRegistrationRecord,
  type RouterLedgerSnapshot,
  type RouterMountRecord,
} from './ax-ledger';
import { createRouterTypeError, RouterError } from './errors';
import { clearNode, createNode, type StaticRouteMap, type TrieNode } from './segment-trie';
import { type RedirectStatus } from './redirect';
import { RoutableBase, runRouteGroup, type RouteGroup } from './group-router';
import { resolveMatch, type MatchState } from './match-route';
import { createWalkPool } from './walk-pool';
import { composeMountPrefix, copyRoutes } from './composition';
import { sealRouterMiddleware as sealRouterMiddlewareImpl } from './middleware-adapter';
import {
  addRoute as addRouteImpl,
  normalizeRegistrationPath,
  pushAnyMethodDefinition,
  registerRedirect,
  type RegistrationState,
} from './registration';
import { createAllowedMethodsMiddleware, createRoutesMiddleware } from './dispatch';
import { createRouterState, resolveRouterOptions } from './state';
import {
  createPrefixMountMemo,
  resolveRouterMountPrefix,
  type PrefixMountMemo,
} from './mount-prefix';
import { resetRouteIdTable } from './route-id';

export { endpoint } from './route-metadata';

export class Router extends RoutableBase {
  private readonly root: TrieNode;
  private readonly opts: Required<RouterOptions>;
  private readonly routerMiddleware: Middleware[] = [];

  private readonly staticRoutes: StaticRouteMap = new Map();

  private readonly routeDefinitions: RouteDefinition[] = [];

  private readonly mounts: RouterMountRecord[] = [];

  private readonly groups: RouteGroupRecord[] = [];

  private readonly registrations: RouteRegistrationRecord[] = [];

  private activeMountPrefix: string | undefined;

  private activeMountOrdinal: number | undefined;

  private mountOrdinalCounter = 0;

  private activeGroupPrefix: string | undefined;

  private hasParamRoutes = false;

  private _sealed = false;

  private _frozen = false;

  private readonly _prefixMemo: PrefixMountMemo = createPrefixMountMemo();

  private readonly state: RegistrationState & MatchState;

  constructor(options: RouterOptions = {}) {
    super();
    this.root = createNode('');
    this.opts = resolveRouterOptions(options);
    this.state = createRouterState(
      this.root,
      this.opts,
      this.staticRoutes,
      this.routeDefinitions,
      this.routerMiddleware
    );
    this.state.onRouteRegistered = (method, path, middleware, metadata, mountPrefix) => {
      const effectiveMountPrefix = mountPrefix ?? this.activeMountPrefix;
      this.registrations.push({
        method,
        path,
        ...(effectiveMountPrefix !== undefined ? { mountPrefix: effectiveMountPrefix } : {}),
        ...(this.activeGroupPrefix !== undefined ? { groupPrefix: this.activeGroupPrefix } : {}),
        middleware,
        ...(metadata !== undefined ? { metadata } : {}),
        ...(this.opts.captureOrigins ? { origin: captureSourceOrigin() } : {}),
      });
    };
  }

  private assertMutable(operation: string): void {
    if (this._frozen) {
      throw new RouterError(`Cannot call ${operation} after the router has been sealed.`, {
        code: 'NR_APP_SEALED',
        fix: 'Register all routes, middleware, groups, and mounts before calling app.ready() / router.seal() or handling the first request.',
        details: { operation },
      });
    }
  }

  private addRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    middleware: Middleware[] = [],
    recordIntrospection = true,
    innerMountPrefix?: string
  ): void {
    this.assertMutable(`router.${method.toLowerCase()}("${path}")`);
    const rawPath: unknown = path;
    if (typeof rawPath !== 'string') {
      throw createRouterTypeError(
        `Route path must be a string, received ${rawPath === null ? 'null' : typeof rawPath}.`,
        {
          code: 'NR_RTR_INVALID_PATH',
          fix: 'Pass a string route path starting with "/" to router methods.',
          details: { receivedType: rawPath === null ? 'null' : typeof rawPath },
        }
      );
    }
    const normalized = normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict);
    const effectiveMountPrefix = composeMountPrefix(this.activeMountPrefix, innerMountPrefix);
    const depthBefore = this.state.maxDepth;
    if (
      addRouteImpl(
        method,
        normalized,
        entries,
        middleware,
        this.state,
        recordIntrospection,
        effectiveMountPrefix,
        this.activeMountOrdinal
      )
    ) {
      this.hasParamRoutes = true;
      this.state.hasParamRoutes = true;
    }
    if (this.state.maxDepth > depthBefore) {
      this.state.walkPool = createWalkPool(this.state.maxDepth);
    }
  }

  protected override _verbRoute(method: HttpMethod, path: string, entries: RouteEntry[]): this {
    this.addRoute(method, path, entries);
    return this;
  }

  route(method: HttpMethod, path: string, ...entries: RouteEntry[]): this {
    return this._verbRoute(method, path, entries);
  }

  all(path: string, ...entries: RouteEntry[]): this {
    for (const method of HTTP_METHODS) {
      this.addRoute(method, path, entries, [], false);
    }
    const normalized = normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict);
    pushAnyMethodDefinition(this.routeDefinitions, normalized);
    this.registrations.push({
      method: '*',
      path: normalized,
      ...(this.activeMountPrefix !== undefined ? { mountPrefix: this.activeMountPrefix } : {}),
      ...(this.activeGroupPrefix !== undefined ? { groupPrefix: this.activeGroupPrefix } : {}),
      middleware: [],
      ...(this.opts.captureOrigins ? { origin: captureSourceOrigin() } : {}),
    });
    return this;
  }

  getRoutes(): readonly RouteDefinition[] {
    return this.routeDefinitions;
  }

  redirect(from: string, to: string, status: RedirectStatus = 301): this {
    registerRedirect(from, to, status, (method, path, entries) => {
      this.addRoute(method, path, entries);
    });
    return this;
  }

  use(
    pathOrMiddleware: string | readonly string[] | Middleware | Router,
    routerOrUndefined?: Router
  ): this {
    this.assertMutable('router.use()');
    if (typeof pathOrMiddleware === 'function') {
      this.routerMiddleware.push(pathOrMiddleware);
    } else if (typeof pathOrMiddleware === 'string' || Array.isArray(pathOrMiddleware)) {
      if (!(routerOrUndefined instanceof Router)) {
        throw new RouterError(
          `router.use(${Array.isArray(pathOrMiddleware) ? 'prefixes' : 'path'}, ...) requires a Router instance as the second argument.`,
          {
            code: 'NR_RTR_INVALID_MOUNT',
            fix: 'Pass a Router instance as the second argument to router.use(prefix, subRouter).',
          }
        );
      }
      this.mount(pathOrMiddleware, routerOrUndefined);
    } else if (pathOrMiddleware instanceof Router) {
      this.mountRouter('', pathOrMiddleware);
    }
    return this;
  }

  mount(path: string | readonly string[], router: Router): this {
    this.assertMutable('router.mount()');
    if (!(router instanceof Router)) {
      throw createRouterTypeError('router.mount() requires a Router instance', {
        code: 'NR_RTR_INVALID_MOUNT',
        fix: 'Pass a Router instance created via createRouter() as the second argument to router.mount().',
      });
    }
    const mountNorm = (p: unknown, nonStr: string): void => {
      if (typeof p !== 'string') {
        throw createRouterTypeError(`${nonStr}, received ${p === null ? 'null' : typeof p}`, {
          code: 'NR_RTR_INVALID_MOUNT_PREFIX',
          fix: 'Provide a non-empty string or string[] prefix to router.mount().',
        });
      }
      if (p.length === 0) {
        throw createRouterTypeError('Route path prefix must be a non-empty string', {
          code: 'NR_RTR_INVALID_MOUNT_PREFIX',
          fix: 'Use "/" for root mount or a non-empty prefix like "/api".',
        });
      }
    };
    const mountOne = (normalized: string): void => {
      this.mountRouter(normalized === '/' ? '' : normalized, router);
    };

    if (Array.isArray(path)) {
      if (path.length === 0) {
        throw new RouterError('router.mount() requires at least one path prefix when an array is provided', {
          code: 'NR_RTR_EMPTY_MOUNT_PREFIXES',
          fix: 'Pass at least one prefix string inside the path array, e.g. router.mount(["/v1"], subRouter).',
        });
      }
      const prefixes = new Set<string>();
      for (const p of path as readonly unknown[]) {
        mountNorm(p, 'Route path prefix must be a string');
        prefixes.add(normalizeRegistrationPath(p as string, '', false));
      }
      for (const normalized of prefixes) mountOne(normalized);
      return this;
    }

    mountNorm(path, 'Route path prefix must be a string or array of strings');
    mountOne(normalizeRegistrationPath(path as string, '', false));
    return this;
  }

  private mountRouter(prefix: string, router: Router): void {
    const differing: string[] = [];
    if (router.opts.caseSensitive !== this.opts.caseSensitive) differing.push('caseSensitive');
    if (router.opts.strict !== this.opts.strict) differing.push('strict');
    if (router.opts.decode !== this.opts.decode) differing.push('decode');
    if (differing.length > 0) {
      throw new RouterError(
        `router.mount() cannot bake routes from a child router with different matching options (${differing.join(', ')}).`,
        {
          code: 'NR_RTR_MOUNT_OPTIONS_MISMATCH',
          fix: `Create the child router with the same ${differing.join(', ')} options as the parent (or mount it through app.route(), which preserves child matching options).`,
          details: { differing },
        }
      );
    }
    const displayPrefix = prefix === '' ? '/' : prefix;
    this.mounts.push({
      prefix: displayPrefix,
      middlewareCount: router.routerMiddleware.length,
      childrenCount: router.registrations.length,
      ...(this.opts.captureOrigins ? { origin: captureSourceOrigin() } : {}),
    });
    const prevMountPrefix = this.activeMountPrefix;
    const prevMountOrdinal = this.activeMountOrdinal;
    this.activeMountPrefix = displayPrefix;
    this.activeMountOrdinal = this.mountOrdinalCounter++;
    try {
      copyRoutes(router.root, prefix, [], router.routerMiddleware, (m, p, e, mw, innerMountPrefix) => {
        this.addRoute(m, p, e, mw, true, innerMountPrefix);
      });
    } finally {
      this.activeMountPrefix = prevMountPrefix;
      this.activeMountOrdinal = prevMountOrdinal;
    }
  }

  match(method: HttpMethod, path: string): RouteMatch | null {
    return resolveMatch(this.state, this.hasParamRoutes, method, path);
  }

  matchesMountPrefix(path: string, prefix: string): string | undefined {
    return resolveRouterMountPrefix(
      this._prefixMemo,
      path,
      prefix,
      this.opts.caseSensitive,
      this.opts.strict
    );
  }

  routes(): Middleware {
    if (this.routerMiddleware.length > 0 && !this._sealed) {
      this._sealed = true;
      sealRouterMiddlewareImpl(this.root, this.staticRoutes, this.routerMiddleware);
    }
    return createRoutesMiddleware(
      this.opts.caseSensitive,
      this.opts.strict,
      this.staticRoutes,
      this.state
    );
  }

  allowedMethods(): Middleware {
    return createAllowedMethodsMiddleware(
      this.root,
      this.opts.caseSensitive,
      this.opts.strict,
      this.opts.decode
    );
  }

  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
    callback?: (router: RouteGroup) => void
  ): this {
    this.assertMutable('router.group()');
    const mwCount = Array.isArray(middlewareOrCallback) ? middlewareOrCallback.length : 0;
    this.groups.push({
      prefix: normalizeRegistrationPath(prefix, this.opts.prefix, this.opts.strict),
      middlewareCount: mwCount,
      ...(this.opts.captureOrigins ? { origin: captureSourceOrigin() } : {}),
    });
    const prevGroupPrefix = this.activeGroupPrefix;
    this.activeGroupPrefix = normalizeRegistrationPath(prefix, this.opts.prefix, this.opts.strict);
    try {
      runRouteGroup(this, prefix, middlewareOrCallback, callback);
    } finally {
      this.activeGroupPrefix = prevGroupPrefix;
    }
    return this;
  }

  get isSealed(): boolean {
    return this._frozen;
  }

  seal(): this {
    this._frozen = true;
    return this;
  }

  compileRoutes(): readonly CompiledRouteIR[] {
    return buildCompiledRoutes(this.root, this.routerMiddleware, this.registrations);
  }

  compileMatcher(routes?: readonly CompiledRouteIR[]): CompiledMatcher {
    return createCompiledMatcher(this.state, routes);
  }

  reset(): void {
    clearNode(this.root);
    this.staticRoutes.clear();
    this.state.staticGet?.clear();
    this.state.staticPost?.clear();
    this.routerMiddleware.length = 0;
    this.hasParamRoutes = false;
    this.state.hasParamRoutes = false;
    this.routeDefinitions.length = 0;
    this.mounts.length = 0;
    this.groups.length = 0;
    this.registrations.length = 0;
    this.state.maxDepth = 0;
    this.state.walkPool = undefined;
    this.state.dodTable = undefined;
    resetRouteIdTable(this.state.routeIds);
    this._sealed = false;
    this._frozen = false;
  }

  [INSPECT_PROVIDER](): AXFragment {
    const snapshot: RouterLedgerSnapshot = {
      prefix: this.opts.prefix,
      caseSensitive: this.opts.caseSensitive,
      strict: this.opts.strict,
      decode: this.opts.decode,
      routerMiddleware: this.routerMiddleware.slice(),
      mounts: this.mounts.slice(),
      groups: this.groups.slice(),
      registrations: this.registrations.slice(),
    };
    return {
      providerId: 'nextrush.router',
      pkg: '@nextrush/router',
      version: '4.4.0',
      state: 'declared',
      data: snapshot,
    };
  }

  _addGroupRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    groupMiddleware: Middleware[],
    recordIntrospection = true
  ): void {
    this.addRoute(method, path, entries, groupMiddleware, recordIntrospection);
  }

  _pushAnyMethodRouteDefinition(path: string): void {
    pushAnyMethodDefinition(
      this.routeDefinitions,
      normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict)
    );
  }
}

export function createRouter(options?: RouterOptions): Router {
  return new Router(options);
}
