import {
  HTTP_METHODS,
  type HttpMethod,
  type Middleware,
  type RouteDefinition,
  type RouteEntry,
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
import { resetRouteIdTable } from './route-id';

export { endpoint } from './route-metadata';

export class Router extends RoutableBase {
  private readonly root: TrieNode;
  private readonly opts: Required<RouterOptions>;
  private readonly routerMiddleware: Middleware[] = [];

  private readonly staticRoutes: StaticRouteMap = new Map();

  private readonly routeDefinitions: RouteDefinition[] = [];

  private hasParamRoutes = false;

  private _sealed = false;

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
  }

  private addRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    middleware: Middleware[] = [],
    recordIntrospection = true
  ): void {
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
    if (typeof pathOrMiddleware === 'function') {
      this.routerMiddleware.push(pathOrMiddleware);
    } else if (typeof pathOrMiddleware === 'string' || Array.isArray(pathOrMiddleware)) {
      if (!(routerOrUndefined instanceof Router)) {
        throw new Error(
          `router.use(${Array.isArray(pathOrMiddleware) ? 'prefixes' : 'path'}, ...) requires a Router instance as the second argument.`
        );
      }
      this.mount(pathOrMiddleware, routerOrUndefined);
    } else if (pathOrMiddleware instanceof Router) {
      this.mountRouter('', pathOrMiddleware);
    }
    return this;
  }

  mount(path: string | readonly string[], router: Router): this {
    if (!(router instanceof Router)) {
      throw new TypeError('router.mount() requires a Router instance');
    }
    const mountNorm = (p: unknown, nonStr: string): void => {
      if (typeof p !== 'string') {
        throw new TypeError(`${nonStr}, received ${p === null ? 'null' : typeof p}`);
      }
      if (p.length === 0) throw new TypeError('Route path prefix must be a non-empty string');
    };
    const mountOne = (normalized: string): void => {
      this.mountRouter(normalized === '/' ? '' : normalized, router);
    };

    if (Array.isArray(path)) {
      if (path.length === 0) {
        throw new Error('router.mount() requires at least one path prefix when an array is provided');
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
    copyRoutes(router.root, prefix, [], router.routerMiddleware, this.addRoute.bind(this));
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
    return createAllowedMethodsMiddleware(this.root, this.opts.caseSensitive, this.opts.strict);
  }

  group(
    prefix: string,
    middlewareOrCallback: Middleware[] | ((router: RouteGroup) => void),
    callback?: (router: RouteGroup) => void
  ): this {
    runRouteGroup(this, prefix, middlewareOrCallback, callback);
    return this;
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
    this.state.maxDepth = 0;
    this.state.walkPool = undefined;
    this.state.dodTable = undefined;
    resetRouteIdTable(this.state.routeIds);
    this._sealed = false;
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
