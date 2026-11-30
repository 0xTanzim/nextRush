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
import { runRouteGroup, type RouteGroup } from './group-router';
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
import { canonicalizePath } from './canonicalize';

/** '/'.charCodeAt(0) — used by {@link Router.matchesMountPrefix}'s boundary check. */
const SLASH_CHAR_CODE = 0x2f;

/** How many `/` separators a canonical path contains. */
function countSeparators(path: string): number {
  let count = 0;
  for (let i = 0; i < path.length; i++) {
    if (path.charCodeAt(i) === SLASH_CHAR_CODE) count += 1;
  }
  return count;
}

/**
 * The tail of `path` starting at its `separators`-th `/` — the character offset
 * of a segment boundary in a string whose fold may have changed lengths.
 * `undefined` when the path has no such separator (the prefix consumed it all).
 */
function remainderAfterSeparators(path: string, separators: number): string | undefined {
  let idx = -1;
  for (let n = 0; n <= separators; n++) {
    idx = path.indexOf('/', idx + 1);
    if (idx === -1) return undefined;
  }
  return path.slice(idx);
}

/** Inline route metadata declaration — re-exported from its own module (RT-3). */
export { endpoint } from './route-metadata';

/**
 * High-performance segment-trie router: O(d) lookup by path segment, with a
 * static-route hash map for an O(1) fast path.
 * @see {@link https://github.com/0xTanzim/nextRush/blob/main/packages/router/README.md | @nextrush/router README}
 */
export class Router {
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

  /**
   * Single-entry memo for {@link matchesMountPrefix}'s canonicalization of the
   * mount prefix, which is fixed at registration time. Declared as separate
   * fields rather than an object so a miss stores without allocating.
   */
  private _prefixMemoRaw: string | undefined = undefined;
  private _prefixMemoCanonical = '';
  private _prefixMemoSeparators = 0;

  /** Memoized state the extracted registration/matching functions read (see {@link createRouterState}). */
  private readonly state: RegistrationState & MatchState;

  constructor(options: RouterOptions = {}) {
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

  get(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('GET', path, entries);
    return this;
  }

  post(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('POST', path, entries);
    return this;
  }

  put(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('PUT', path, entries);
    return this;
  }

  delete(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('DELETE', path, entries);
    return this;
  }

  patch(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('PATCH', path, entries);
    return this;
  }

  head(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('HEAD', path, entries);
    return this;
  }

  options(path: string, ...entries: RouteEntry[]): this {
    this.addRoute('OPTIONS', path, entries);
    return this;
  }

  /**
   * Register a route for every HTTP method under one consolidated `isAnyMethod`
   * introspection row (T016) — matching is unchanged (see {@link pushAnyMethodDefinition}).
   */
  all(path: string, ...entries: RouteEntry[]): this {
    // recordIntrospection=false: insert each per-method handler without its own
    // introspection row; the single consolidated row below replaces all 7.
    for (const method of HTTP_METHODS) {
      this.addRoute(method, path, entries, [], false);
    }
    pushAnyMethodDefinition(
      this.routeDefinitions,
      normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict)
    );
    return this;
  }

  route(method: HttpMethod, path: string, ...entries: RouteEntry[]): this {
    this.addRoute(method, path, entries);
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
    } else if (typeof pathOrMiddleware === 'string') {
      throw new Error(
        `router.use('${pathOrMiddleware}', ...) requires a Router instance as the second argument. ` +
          'Use router.group(prefix, callback) for prefix-scoped middleware, ' +
          'or router.use(middlewareFn) to register middleware without a prefix.'
      );
    } else if (Array.isArray(pathOrMiddleware)) {
      throw new Error(
        'router.use(prefixes, ...) requires a Router instance as the second argument.'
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
      for (const p of path as readonly unknown[]) {
        if (typeof p !== 'string') {
          const actualP: unknown = p;
          throw new TypeError(
            `Route path prefix must be a string, received ${actualP === null ? 'null' : typeof actualP}`
          );
        }
        if (p.length === 0) {
          throw new TypeError('Route path prefix must be a non-empty string');
        }
      }
      const seen = new Set<string>();
      for (const p of path as readonly string[]) {
        const normalized = this.normalizeMountPrefix(p);
        if (!seen.has(normalized)) {
          seen.add(normalized);
          this.mount(normalized, router);
        }
      }
      return this;
    }

    if (typeof (path as unknown) !== 'string') {
      const actualPath: unknown = path;
      throw new TypeError(
        `Route path prefix must be a string or array of strings, received ${actualPath === null ? 'null' : typeof actualPath}`
      );
    }

    const singlePath = path as string;
    const normalized = this.normalizeMountPrefix(singlePath);
    this.mountRouter(normalized === '/' ? '' : normalized, router);
    return this;
  }

  /**
   * Normalize a sub-router mount path prefix:
   * - Collapses consecutive slashes (e.g. `//api///` -> `/api`, `/api//v1` -> `/api/v1`)
   * - Strips trailing slashes (except for root `/`)
   * - Ensures a leading slash
   */
  private normalizeMountPrefix(path: string): string {
    let normalized = path;
    if (normalized.includes('//')) {
      normalized = normalized.replace(/\/+/g, '/');
    }
    while (normalized.length > 1 && normalized.endsWith('/')) {
      normalized = normalized.slice(0, -1);
    }
    if (!normalized.startsWith('/')) {
      normalized = '/' + normalized;
    }
    return normalized;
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
    const canonical = canonicalizePath(path, this.opts.caseSensitive, this.opts.strict);
    if (canonical.rejected) return undefined;

    // The prefix is fixed at registration time, so canonicalizing it on every
    // request is pure waste — it was ~150 ns of the ~557 ns each mounted router
    // added to dispatch. Memoized rather than precomputed at `route()` time so
    // the `Routable.matchesMountPrefix` contract still accepts any prefix
    // string from any caller. One entry is enough: a router is normally mounted
    // once, and a second prefix only costs a miss.
    let canonicalPrefix: string;
    let prefixSeparators: number;
    if (this._prefixMemoRaw === prefix) {
      canonicalPrefix = this._prefixMemoCanonical;
      prefixSeparators = this._prefixMemoSeparators;
    } else {
      canonicalPrefix = canonicalizePath(prefix, this.opts.caseSensitive, this.opts.strict).path;
      prefixSeparators = countSeparators(canonicalPrefix);
      this._prefixMemoRaw = prefix;
      this._prefixMemoCanonical = canonicalPrefix;
      this._prefixMemoSeparators = prefixSeparators;
    }

    const prefixLen = canonicalPrefix.length;
    if (!canonical.path.startsWith(canonicalPrefix)) return undefined;

    const hasCharAfterPrefix = prefixLen < canonical.path.length;
    if (hasCharAfterPrefix && canonical.path.charCodeAt(prefixLen) !== SLASH_CHAR_CODE) {
      return undefined;
    }

    // The boundary is a segment boundary, and both forms have identical segment
    // structure, so the separator that ends the prefix is the same one in each —
    // only its character offset can differ. When nothing folded, the two forms
    // are the same string and this is exactly the offset slice it replaced.
    const remainder = remainderAfterSeparators(canonical.valuePath, prefixSeparators);
    return remainder === undefined || remainder === '' ? '/' : remainder;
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
      (method, path, canonical) =>
        resolveMatch(this.state, this.hasParamRoutes, method, path, canonical),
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
