/**
 * @nextrush/router - Router Implementation
 *
 * The public `Router` shell: a thin, chainable facade delegating registration,
 * matching, dispatch, composition, and grouping to focused sibling modules
 * (design.md D1/D2). Segment trie keyed by whole path segments, not a radix tree.
 *
 * @packageDocumentation
 */

import {
  HTTP_METHODS,
  type HttpMethod,
  type Middleware,
  type RouteDefinition,
  type RouteEntry,
  type RouteHandler,
  type RouteMatch,
  type RouterOptions,
} from '@nextrush/types';
import { clearNode, createNode, type StaticRouteMap, type TrieNode } from './segment-trie';
import { type RedirectStatus } from './redirect';
import { RoutableBase, runRouteGroup, type RouteGroup } from './group-router';
import { resolveMatch, type MatchState } from './match-route';
import { createWalkPool } from './walk-pool';
import { copyRoutes } from './composition';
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

/** Inline route metadata declaration — re-exported from its own module (RT-3). */
export { endpoint } from './route-metadata';

/**
 * High-performance segment-trie router: O(d) lookup by path segment, with a
 * static-route hash map for an O(1) fast path.
 * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md | @nextrush/router README}
 */
export class Router extends RoutableBase {
  private readonly root: TrieNode;
  private readonly opts: Required<RouterOptions>;
  private readonly routerMiddleware: Middleware[] = [];

  /** Static-route fast path: method-nested map for O(1) lookup with no per-request key string (HP-9). */
  private readonly staticRoutes: StaticRouteMap = new Map();

  /**
   * Introspection registry, kept SEPARATE from the hot-path trie/staticRoutes
   * so request dispatch never reads metadata — only getRoutes() touches it.
   */
  private readonly routeDefinitions: RouteDefinition[] = [];

  /** Whether any routes have params or wildcards (disables static-only fast path) */
  private hasParamRoutes = false;

  /** Whether router-level middleware has already been sealed into executors (audit RT-7) */
  private _sealed = false;

  /** Single-entry memo for {@link matchesMountPrefix}'s fixed prefix canonicalization. */
  private readonly _prefixMemo: PrefixMountMemo = createPrefixMountMemo();

  /** Memoized state the extracted registration/matching functions read (see {@link createRouterState}). */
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
  }

  /**
   * Validate + normalize a raw path, then delegate trie insertion to the
   * extracted `addRoute` (design.md D2); flips `hasParamRoutes` from its return.
   */
  private addRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    middleware: Middleware[] = [],
    recordIntrospection = true
  ): void {
    // Guard untyped-JS callers: a non-string path would coerce to a bogus literal route.
    const rawPath: unknown = path;
    if (typeof rawPath !== 'string') {
      throw new TypeError(
        `Route path must be a string, received ${rawPath === null ? 'null' : typeof rawPath}.`
      );
    }
    const normalized = normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict);
    const depthBefore = this.state.maxDepth;
    if (addRouteImpl(method, normalized, entries, middleware, this.state, recordIntrospection)) {
      this.hasParamRoutes = true;
      this.state.hasParamRoutes = true;
    }
    // Rebuild the pool only when maxDepth actually grew (F-02) — a cheap,
    // registration-time-only check; never runs per-request.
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
    pushAnyMethodDefinition(
      this.routeDefinitions,
      normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict)
    );
    return this;
  }

  /**
   * Every registered route as a read-only list, for renderers (`@nextrush/openapi`,
   * SDK/RPC generators). Doc-generation-time only — never on the request path.
   */
  getRoutes(): readonly RouteDefinition[] {
    return this.routeDefinitions;
  }

  /**
   * Register a redirect from one path to another (301 by default). 307/308
   * additionally register POST/PUT/PATCH/DELETE to preserve the method.
   * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md#redirects | README: Redirects}
   */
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
    if (typeof pathOrMiddleware === 'function') {
      this.routerMiddleware.push(pathOrMiddleware);
    } else if (
      (typeof pathOrMiddleware === 'string' || Array.isArray(pathOrMiddleware)) &&
      routerOrUndefined instanceof Router
    ) {
      this.mount(pathOrMiddleware, routerOrUndefined);
    } else if (typeof pathOrMiddleware === 'string' || Array.isArray(pathOrMiddleware)) {
      throw new Error(
        `router.use(${Array.isArray(pathOrMiddleware) ? 'prefixes' : 'path'}, ...) requires a Router instance as the second argument.`
      );
    } else if (pathOrMiddleware instanceof Router) {
      this.mountRouter('', pathOrMiddleware);
    }
    return this;
  }

  /**
   * Mount a sub-router at one or more path prefixes — the explicit, more
   * semantic equivalent of `router.use(path, subRouter)`.
   * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md#sub-router-mounting | README: Sub-Router Mounting}
   */
  mount(path: string | readonly string[], router: Router): this {
    if (!(router instanceof Router)) {
      throw new TypeError('router.mount() requires a Router instance');
    }

    if (Array.isArray(path)) {
      if (path.length === 0) {
        throw new Error('router.mount() requires at least one path prefix when an array is provided');
      }
      const prefixes = new Set<string>();
      for (const p of path as readonly unknown[]) {
        if (typeof p !== 'string') {
          throw new TypeError(`Route path prefix must be a string, received ${p === null ? 'null' : typeof p}`);
        }
        if (p.length === 0) {
          throw new TypeError('Route path prefix must be a non-empty string');
        }
        prefixes.add(normalizeRegistrationPath(p, '', false));
      }
      for (const normalized of prefixes) {
        this.mountRouter(normalized === '/' ? '' : normalized, router);
      }
      return this;
    }

    if (typeof (path as unknown) !== 'string') {
      throw new TypeError(
        `Route path prefix must be a string or array of strings, received ${(path as unknown) === null ? 'null' : typeof path}`
      );
    }

    const normalized = normalizeRegistrationPath(path as string, '', false);
    this.mountRouter(normalized === '/' ? '' : normalized, router);
    return this;
  }

  /** Mount a sub-router, carrying its own `routerMiddleware` onto every copied route. */
  private mountRouter(prefix: string, router: Router): void {
    copyRoutes(router.root, prefix, [], router.routerMiddleware, this.addRoute.bind(this));
  }

  /** Match a request to a route — delegates to {@link resolveMatch} (design.md D1). */
  match(method: HttpMethod, path: string): RouteMatch | null {
    return resolveMatch(this.state, this.hasParamRoutes, method, path);
  }

  /**
   * Test whether `path` falls under `prefix` using this router's OWN
   * canonicalization (case folding per `caseSensitive`, structural
   * normalization) — the mount-boundary counterpart to {@link match}, so a
   * router mounted via `Application.route()` is tested with the identical
   * rule it dispatches with (RFC-029, task 3.8). Implements the optional
   * `Routable.matchesMountPrefix` contract from `@nextrush/core`.
   *
   * The *boundary test* is a matching decision, so it uses the folded path. The
   * returned *remainder* is published as `ctx.path` for the mounted router,
   * which re-canonicalizes it — so it is taken from the case-preserved path
   * instead. A fold on the way in would be unrecoverable: the mounted router
   * would see an already-lowercase remainder and bind lowercase values from it.
   *
   * @param path - The full request path being tested for this mount.
   * @param prefix - The normalized mount prefix (leading `/`, no trailing `/`).
   * @returns The path's remainder past the prefix (e.g. `/Users` for a
   *   `/ADMIN/Users` request mounted at `/admin`), or `undefined` when `path`
   *   is not under `prefix` per this router's canonicalization.
   */
  matchesMountPrefix(path: string, prefix: string): string | undefined {
    return resolveRouterMountPrefix(
      this._prefixMemo,
      path,
      prefix,
      this.opts.caseSensitive,
      this.opts.strict
    );
  }

  /**
   * Return the router's dispatch middleware — mount this on the application.
   * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md#routerroutes | README: router.routes()}
   */
  routes(): Middleware {
    // Seal router middleware into every executor once (audit RT-7 idempotency):
    // routes() may run more than once, so the _sealed guard prevents re-prepend.
    if (this.routerMiddleware.length > 0 && !this._sealed) {
      this._sealed = true;
      sealRouterMiddlewareImpl(this.root, this.staticRoutes, this.routerMiddleware);
    }
    // The dispatch path already canonicalized the exact input this closure is
    // handed, so it forwards the canonical pair instead of letting `matchRoute`
    // re-derive it — and, crucially, forwards the case-preserved value path that
    // re-deriving could not recover. `Router.match()` stays a two-argument public
    // method and still normalizes its own input for every other caller.
    return createRoutesMiddleware(
      this.opts.caseSensitive,
      this.opts.strict,
      this.staticRoutes,
      this.state
    );
  }

  /**
   * Generate allowed-methods middleware. Responds to OPTIONS with an `Allow`
   * header and returns 405 for a known path hit with an unregistered method.
   */
  allowedMethods(): Middleware {
    return createAllowedMethodsMiddleware(this.root, this.opts.caseSensitive, this.opts.strict);
  }

  /**
   * Create a route group with a shared prefix and middleware. The callback
   * receives a {@link RouteGroup} to register routes against.
   * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md#route-groups | README: Route Groups}
   */
  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
    callback?: (router: RouteGroup) => void
  ): this {
    runRouteGroup(this, prefix, middlewareOrCallback, callback);
    return this;
  }

  /**
   * Remove all routes and middleware, resetting the router to its initial
   * state — for test isolation or hot-reload re-registration.
   */
  reset(): void {
    clearNode(this.root);
    this.staticRoutes.clear();
    this.state.staticGet?.clear();
    this.state.staticPost?.clear();
    this.routerMiddleware.length = 0;
    this.hasParamRoutes = false;
    this.state.hasParamRoutes = false;
    // Clear the introspection registry too, or getRoutes()/OpenAPI would emit
    // ghost routes after a reset (audit RT-1).
    this.routeDefinitions.length = 0;
    // Reset the walk-frame pool sizing too (F-02) — otherwise maxDepth would
    // keep reporting a since-cleared route's depth, and the pool would stay
    // needlessly oversized for whatever gets registered next.
    this.state.maxDepth = 0;
    this.state.walkPool = undefined;
    this.state.dodTable = undefined;
    this._sealed = false;
  }

  /** Register a route on behalf of a {@link RouteGroup} (group context). @internal */
  _addGroupRoute(
    method: HttpMethod,
    path: string,
    handlers: RouteHandler[],
    groupMiddleware: Middleware[],
    recordIntrospection = true
  ): void {
    this.addRoute(method, path, handlers, groupMiddleware, recordIntrospection);
  }

  /**
   * Group-facing entry point to {@link pushAnyMethodDefinition} — a group's `.all()`
   * records its consolidated row here since group routes live on the parent. @internal
   */
  _pushAnyMethodRouteDefinition(path: string): void {
    pushAnyMethodDefinition(
      this.routeDefinitions,
      normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict)
    );
  }
}

/**
 * Create a new {@link Router} instance.
 * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md#quick-start | README: Quick Start}
 */
export function createRouter(options?: RouterOptions): Router {
  return new Router(options);
}
