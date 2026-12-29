import { HTTP_METHODS } from '@nextrush/http-codec/http';
import {
  ROUTER_SEAL_CONTROL_KEY,
  ROUTES_OWNER_KEY,
  ROUTES_OWNERS_KEY,
} from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  HttpMethod,
  Middleware,
  RouteEntry,
  RouteMatch,
  RouterOptions,
  SourceOrigin,
} from '@nextrush/types';
import {
  buildCompiledRoutes,
  clearNode,
  createCompiledMatcher,
  createNode,
  createRouterState,
  EMPTY_MIDDLEWARE,
  resolveMatch,
  resolveRouterOptions,
  type MatchState,
  type StaticRouteMap,
  type TrieNode,
} from './compiled-trie';
import { createRouterTypeError, RouterError } from './errors';
import { type RedirectStatus } from './redirect';
import { RoutableBase, runRouteGroup, type RouteGroup } from './group-router';
import { composeMountPrefix, copyRoutes, type MountDelta } from './composition';
import {
  addRoute as addRouteImpl,
  normalizeRegistrationPath,
  registerRedirect,
  type RegistrationState,
} from './registration';
import { createAllowedMethodsMiddleware, createCompiledRoutesMiddleware } from './dispatch';
import {
  createPrefixMountMemo,
  resolveRouterMountPrefix,
  type PrefixMountMemo,
} from './mount-prefix';
import { resetRouteIdTable } from './route-id';
import {
  ROUTER_LEDGER,
  routerOriginHook,
  type RouterInternalLedger,
} from './router-internals';

export interface RouterMountRecord {
  readonly prefix: string;
  readonly middlewareCount: number;
  readonly childrenCount: number;
  readonly origin?: SourceOrigin;
}

export interface RouteGroupRecord {
  readonly prefix: string;
  readonly middlewareCount: number;
  readonly origin?: SourceOrigin;
}

export interface RouterLedgerSnapshot {
  readonly prefix: string;
  readonly caseSensitive: boolean;
  readonly strict: boolean;
  readonly decode?: boolean;
  readonly routerMiddleware: readonly Middleware[];
  readonly mounts: readonly RouterMountRecord[];
  readonly groups: readonly RouteGroupRecord[];
  readonly routes: readonly CompiledRouteIR[];
}

export { endpoint } from './route-metadata';

function isMountDelta(value: unknown): value is MountDelta {
  return (
    value !== null &&
    typeof value === 'object' &&
    Array.isArray((value as { patterns?: unknown }).patterns)
  );
}

function trackMiddlewareOwners(target: Set<Router>, candidate: unknown): void {
  if (candidate === null || (typeof candidate !== 'function' && typeof candidate !== 'object')) {
    return;
  }
  const rec = candidate as Record<symbol, unknown>;
  const owner = rec[ROUTES_OWNER_KEY];
  if (owner instanceof Router) target.add(owner);
  const owners = rec[ROUTES_OWNERS_KEY];
  if (Array.isArray(owners)) {
    for (const item of owners) {
      if (item instanceof Router) target.add(item);
    }
  }
}

export class Router extends RoutableBase {
  private readonly root: TrieNode;
  private readonly opts: Required<RouterOptions>;
  private readonly _matchingOptions: {
    readonly prefix: string;
    readonly caseSensitive: boolean;
    readonly strict: boolean;
    readonly decode: boolean;
  };
  private readonly routerMiddleware: Middleware[] = [];
  private readonly _childRouters = new Set<Router>();
  private _activeMountDelta: MountDelta | undefined;
  private _activeMountDeltaHasOrdinal = false;

  private readonly staticRoutes: StaticRouteMap = new Map();

  private readonly mounts: RouterMountRecord[] = [];

  private readonly groups: RouteGroupRecord[] = [];

  private activeMountPrefix: string | undefined;

  private activeMountOrdinal: number | undefined;

  private mountOrdinalCounter = 0;

  private activeGroupPrefix: string | undefined;

  private hasParamRoutes = false;

  private _sealedExplicit = false;

  private _sealMountPrefix: string | undefined;

  private _sealOwners: Set<object> | undefined;

  private _mountOwners: Map<object, Map<string, number>> | undefined;

  private _appMountOwner: object | undefined;

  private readonly _prefixMemo: PrefixMountMemo = createPrefixMountMemo();

  private readonly state: RegistrationState & MatchState;

  constructor(options: RouterOptions = {}) {
    super();
    this.root = createNode('');
    this.opts = resolveRouterOptions(options);
    this._matchingOptions = Object.freeze({
      prefix: this.opts.prefix,
      caseSensitive: this.opts.caseSensitive,
      strict: this.opts.strict,
      decode: this.opts.decode,
    });
    this.state = createRouterState(
      this.root,
      this.opts,
      this.staticRoutes,
      this.routerMiddleware
    );
  }

  get matchingOptions(): {
    readonly prefix: string;
    readonly caseSensitive: boolean;
    readonly strict: boolean;
    readonly decode: boolean;
  } {
    return this._matchingOptions;
  }

  get childRouters(): ReadonlySet<Router> {
    return this._childRouters;
  }

  private hasMountSeal(): boolean {
    return (
      this._sealMountPrefix !== undefined ||
      (this._mountOwners !== undefined && this._mountOwners.size > 0)
    );
  }

  private getMountSealPrefix(): string {
    if (this._sealMountPrefix !== undefined) return this._sealMountPrefix;
    const firstOwner = this._mountOwners?.values().next();
    const firstPrefix = firstOwner?.done === false ? firstOwner.value.keys().next() : undefined;
    return firstPrefix !== undefined && !firstPrefix.done ? firstPrefix.value : '/';
  }

  private isExplicitlySealed(): boolean {
    return this._sealedExplicit || (this._sealOwners !== undefined && this._sealOwners.size > 0);
  }

  private assertNotExplicitlySealed(operation: string): void {
    if (!this.isExplicitlySealed()) return;
    throw new RouterError(`Cannot call ${operation} after the router has been sealed.`, {
      code: 'NR_APP_SEALED',
      fix: 'Register all routes, middleware, groups, and mounts before calling app.ready() / router.seal() or handling the first request.',
      details: { operation, sealedBy: 'explicit' },
    });
  }

  private assertMutable(operation: string): void {
    if (this.hasMountSeal()) {
      const prefix = this.getMountSealPrefix();
      throw new RouterError(
        `Cannot call ${operation}: this router was sealed by its mount at "${prefix}", and mounting copies routes eagerly.`,
        {
          code: 'NR_APP_SEALED',
          fix: `Register every route, middleware, group, and nested mount on this router before app.route("${prefix}", router) / router.mount("${prefix}", router); mounting copies routes eagerly and would silently drop anything registered afterwards.`,
          details: { operation, mountPrefix: prefix, sealedBy: 'mount' },
        }
      );
    }
    this.assertNotExplicitlySealed(operation);
  }

  private claimForMount(prefix: string, operation = 'router.mount()', owner?: object): void {
    if (owner !== undefined) {
      this.assertNotExplicitlySealed(operation);
      const owners = (this._mountOwners ??= new Map<object, Map<string, number>>());
      const prefixes = owners.get(owner) ?? new Map<string, number>();
      prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1);
      owners.set(owner, prefixes);
      return;
    }
    if (this._sealMountPrefix !== undefined) return;
    this.assertNotExplicitlySealed(operation);
    this._sealMountPrefix = prefix;
  }

  private addRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    middleware: Middleware[] = EMPTY_MIDDLEWARE,
    isAnyMethod = false,
    innerMountPrefix?: string
  ): void {
    if (
      this._sealedExplicit ||
      this._sealMountPrefix !== undefined ||
      this._mountOwners !== undefined ||
      this._sealOwners !== undefined
    ) {
      this.assertMutable(`router.${method.toLowerCase()}("${path}")`);
    }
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
    const normalized =
      this.opts.prefix.length === 0 &&
      path.length > 1 &&
      path.charCodeAt(0) === 0x2f &&
      (this.opts.strict || path.charCodeAt(path.length - 1) !== 0x2f) &&
      !path.includes('//')
        ? path
        : normalizeRegistrationPath(path, this.opts.prefix, this.opts.strict);
    const effectiveMountPrefix = composeMountPrefix(this.activeMountPrefix, innerMountPrefix);
    const origin = this.opts.captureOrigins ? routerOriginHook.capture?.() : undefined;
    const activeDelta = this._activeMountDelta;
    const recordAdded =
      activeDelta !== undefined
        ? (m: HttpMethod, pattern: string, hasDerivedHead: boolean): void => {
            activeDelta.patterns.push(`${m} ${pattern}`);
            if (hasDerivedHead) activeDelta.patterns.push(`HEAD ${pattern}`);
            if (this.activeMountOrdinal !== undefined && !this._activeMountDeltaHasOrdinal) {
              this._activeMountDeltaHasOrdinal = true;
              (activeDelta.ordinals ??= []).push(this.activeMountOrdinal);
            }
          }
        : undefined;
    if (
      addRouteImpl(
        method,
        normalized,
        entries,
        middleware,
        this.state,
        effectiveMountPrefix,
        this.activeMountOrdinal,
        origin !== undefined || this.activeGroupPrefix !== undefined || isAnyMethod
          ? {
              ...(origin !== undefined ? { origin } : {}),
              ...(this.activeGroupPrefix !== undefined ? { groupPrefix: this.activeGroupPrefix } : {}),
              ...(isAnyMethod ? { isAnyMethod: true } : {}),
            }
          : undefined,
        recordAdded
      )
    ) {
      this.hasParamRoutes = true;
      this.state.hasParamRoutes = true;
    }
    if (middleware.length > 0) {
      for (const mw of middleware) trackMiddlewareOwners(this._childRouters, mw);
    }
    if (entries.length === 1) {
      const e0 = entries[0];
      if (typeof e0 === 'function') {
        const rec = e0 as unknown as Record<symbol, unknown>;
        if (rec[ROUTES_OWNER_KEY] !== undefined || rec[ROUTES_OWNERS_KEY] !== undefined) {
          trackMiddlewareOwners(this._childRouters, e0);
        }
      } else {
        trackMiddlewareOwners(this._childRouters, e0);
      }
    } else {
      for (const entry of entries) trackMiddlewareOwners(this._childRouters, entry);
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
      this.addRoute(method, path, entries, [], true);
    }
    return this;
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
      trackMiddlewareOwners(this._childRouters, pathOrMiddleware);
      this.state.version++;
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
    } else {
      throw new RouterError('router.use() requires a middleware or Router', {
        code: 'NR_RTR_INVALID_MIDDLEWARE',
        fix: 'Pass a middleware, Router, or (prefix, Router).',
      });
    }
    return this;
  }

  mount(path: string | readonly string[], router: Router, delta?: MountDelta): this {
    this.assertMutable('router.mount()');
    if (!(router instanceof Router)) {
      throw createRouterTypeError('router.mount() requires a Router instance', {
        code: 'NR_RTR_INVALID_MOUNT',
        fix: 'Pass a Router instance created via createRouter() as the second argument to router.mount().',
      });
    }
    const prevDelta = this._activeMountDelta;
    const nextDelta = isMountDelta(delta) ? delta : undefined;
    if (nextDelta !== undefined) this._activeMountDelta = nextDelta;
    try {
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
    } finally {
      if (nextDelta !== undefined) this._activeMountDelta = prevDelta;
    }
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
    const prevMountPrefix = this.activeMountPrefix;
    const prevMountOrdinal = this.activeMountOrdinal;
    const prevDeltaHasOrdinal = this._activeMountDeltaHasOrdinal;
    const prevSealMountPrefix = router._sealMountPrefix;
    const hadChild = this._childRouters.has(router);
    if (this._appMountOwner === undefined || !router._mountOwners?.has(this._appMountOwner)) {
      router.claimForMount(displayPrefix);
    }
    let pushedMount = false;
    let copiedCount = 0;
    try {
      const mountRecord: {
        readonly prefix: string;
        readonly middlewareCount: number;
        childrenCount: number;
        readonly origin?: SourceOrigin;
      } = {
        prefix: displayPrefix,
        middlewareCount: router.routerMiddleware.length,
        childrenCount: 0,
        ...(this.opts.captureOrigins ? { origin: routerOriginHook.capture?.() } : {}),
      };
      this.mounts.push(mountRecord);
      pushedMount = true;
      this._childRouters.add(router);
      this.activeMountPrefix = displayPrefix;
      this.activeMountOrdinal = this.mountOrdinalCounter++;
      this._activeMountDeltaHasOrdinal = false;
      copyRoutes(router.root, prefix, [], router.routerMiddleware, (m, p, e, mw, innerMountPrefix) => {
        this.addRoute(m, p, e, mw, false, innerMountPrefix);
        copiedCount++;
      });
      mountRecord.childrenCount = copiedCount;
      this.state.version++;
    } catch (err) {
      if (copiedCount === 0) {
        if (pushedMount) this.mounts.pop();
        if (!hadChild) this._childRouters.delete(router);
        router._sealMountPrefix = prevSealMountPrefix;
      } else {
        this.state.version++;
      }
      throw err;
    } finally {
      this.activeMountPrefix = prevMountPrefix;
      this.activeMountOrdinal = prevMountOrdinal;
      this._activeMountDeltaHasOrdinal = prevDeltaHasOrdinal;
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
    const middleware = createCompiledRoutesMiddleware(this.state);
    Object.defineProperty(middleware, ROUTES_OWNER_KEY, {
      value: this,
      enumerable: false,
    });
    return middleware;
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
    const normalizedPrefix = normalizeRegistrationPath(prefix, this.opts.prefix, this.opts.strict);
    this.groups.push({
      prefix: normalizedPrefix,
      middlewareCount: mwCount,
      ...(this.opts.captureOrigins ? { origin: routerOriginHook.capture?.() } : {}),
    });
    const prevGroupPrefix = this.activeGroupPrefix;
    this.activeGroupPrefix = normalizedPrefix;
    try {
      runRouteGroup(this, prefix, middlewareOrCallback, callback);
    } finally {
      this.activeGroupPrefix = prevGroupPrefix;
    }
    return this;
  }

  get isSealed(): boolean {
    return this.hasMountSeal() || this.isExplicitlySealed();
  }

  seal(): this {
    this._sealedExplicit = true;
    return this;
  }

  [ROUTER_SEAL_CONTROL_KEY](): {
    seal: (owner?: object) => void;
    unseal: (owner?: object) => void;
    claimForMount: (prefix: string, operation?: string, owner?: object) => void;
    unclaimMount: (owner: object, prefix: string) => void;
    withMountOwner: <T>(owner: object, fn: () => T) => T;
  } {
    return {
      seal: (owner?: object) => {
        if (owner !== undefined) {
          (this._sealOwners ??= new Set()).add(owner);
        } else {
          this._sealedExplicit = true;
        }
      },
      unseal: (owner?: object) => {
        if (owner !== undefined) {
          this._sealOwners?.delete(owner);
          this._mountOwners?.delete(owner);
          return;
        }
        this._sealedExplicit = false;
        this._sealMountPrefix = undefined;
        this._sealOwners?.clear();
        this._mountOwners?.clear();
      },
      claimForMount: (prefix: string, operation?: string, owner?: object) => {
        this.claimForMount(prefix, operation, owner);
      },
      unclaimMount: (owner: object, prefix: string) => {
        const prefixes = this._mountOwners?.get(owner);
        const count = prefixes?.get(prefix);
        if (prefixes === undefined || count === undefined) return;
        if (count > 1) {
          prefixes.set(prefix, count - 1);
          return;
        }
        prefixes.delete(prefix);
        if (prefixes.size === 0) this._mountOwners?.delete(owner);
      },
      withMountOwner: <T>(owner: object, fn: () => T): T => {
        const prev = this._appMountOwner;
        this._appMountOwner = owner;
        try {
          return fn();
        } finally {
          this._appMountOwner = prev;
        }
      },
    };
  }

  compileRoutes(): readonly CompiledRouteIR[] {
    return buildCompiledRoutes(this.root, this.routerMiddleware);
  }

  compileMatcher(routes?: readonly CompiledRouteIR[]): CompiledMatcher {
    return createCompiledMatcher(this.state, routes);
  }

  reset(): void {
    this.assertMutable('router.reset()');
    clearNode(this.root);
    this.staticRoutes.clear();
    this.state.staticGet?.clear();
    this.state.staticHead?.clear();
    this.state.staticPost?.clear();
    this.routerMiddleware.length = 0;
    this._childRouters.clear();
    this.hasParamRoutes = false;
    this.state.hasParamRoutes = false;
    this.state.hasUnsafeStaticKey = false;
    this.mounts.length = 0;
    this.groups.length = 0;
    this.state.maxDepth = 0;
    this.state.version++;
    this.state.compiledRoutesCache = undefined;
    resetRouteIdTable(this.state.routeIds);
  }

  [ROUTER_LEDGER](): RouterInternalLedger {
    return {
      routerMiddleware: this.routerMiddleware.slice(),
      mounts: this.mounts.slice(),
      groups: this.groups.slice(),
    };
  }

  _addGroupRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    groupMiddleware: Middleware[],
    isAnyMethod = false
  ): void {
    this.addRoute(method, path, entries, groupMiddleware, isAnyMethod);
  }
}

export function createRouter(options?: RouterOptions): Router {
  return new Router(options);
}
