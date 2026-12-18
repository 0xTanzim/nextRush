import {
  HTTP_METHODS,
  INSPECT_PROVIDER,
  ROUTES_OWNER_KEY,
  type AXFragment,
  type CompiledMatcher,
  type CompiledRouteIR,
  type HttpMethod,
  type Middleware,
  type RouteEntry,
  type RouteMatch,
  type RouterOptions,
  type SourceOrigin,
} from '@nextrush/types';
import { ROUTER_SEAL_CONTROL_KEY } from '@nextrush/types/symbols';
import { buildCompiledRoutes, createCompiledMatcher } from './compiled-matcher';
import { createRouterTypeError, RouterError } from './errors';
import { clearNode, createNode, type StaticRouteMap, type TrieNode } from './segment-trie';
import { type RedirectStatus } from './redirect';
import { RoutableBase, runRouteGroup, type RouteGroup } from './group-router';
import { resolveMatch, type MatchState } from './match-route';
import { createWalkPool } from './walk-pool';
import { composeMountPrefix, copyRoutes } from './composition';
import {
  addRoute as addRouteImpl,
  normalizeRegistrationPath,
  registerRedirect,
  type RegistrationState,
} from './registration';
import { createAllowedMethodsMiddleware, createCompiledRoutesMiddleware } from './dispatch';
import { createRouterState, resolveRouterOptions } from './state';
import {
  createPrefixMountMemo,
  resolveRouterMountPrefix,
  type PrefixMountMemo,
} from './mount-prefix';
import { resetRouteIdTable } from './route-id';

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

function captureSourceOrigin(): SourceOrigin | undefined {
  const stack = new Error().stack;
  if (!stack) return undefined;
  const lines = stack.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (
      !line ||
      line.includes('packages/router/src/') ||
      line.includes('packages/router/dist/') ||
      line.includes('@nextrush/router')
    ) {
      continue;
    }
    const match = /\(([^()]+):(\d+):(\d+)\)\s*$/.exec(line) ?? /at\s+([^()\s]+):(\d+):(\d+)\s*$/.exec(line);
    if (match?.[1] && match[2] && match[3]) {
      return {
        file: match[1],
        line: Number(match[2]),
        column: Number(match[3]),
      };
    }
  }
  return undefined;
}

export { endpoint } from './route-metadata';

export class Router extends RoutableBase {
  private readonly root: TrieNode;
  private readonly opts: Required<RouterOptions>;
  private readonly routerMiddleware: Middleware[] = [];

  private readonly staticRoutes: StaticRouteMap = new Map();

  private readonly mounts: RouterMountRecord[] = [];

  private readonly groups: RouteGroupRecord[] = [];

  private activeMountPrefix: string | undefined;

  private activeMountOrdinal: number | undefined;

  private mountOrdinalCounter = 0;

  private activeGroupPrefix: string | undefined;

  private hasParamRoutes = false;

  private _sealedBy: 'mount' | 'explicit' | undefined;

  private _sealMountPrefix: string | undefined;

  private _copiedIntoParent = false;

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
      this.routerMiddleware
    );
  }

  private assertMutable(operation: string): void {
    const sealedBy = this._sealedBy;
    if (sealedBy === 'mount') {
      const prefix = this._sealMountPrefix ?? '/';
      throw new RouterError(
        `Cannot call ${operation}: this router was sealed by its mount at "${prefix}", and mounting copies routes eagerly.`,
        {
          code: 'NR_APP_SEALED',
          fix: `Register every route, middleware, group, and nested mount on this router before app.route("${prefix}", router) / router.mount("${prefix}", router); mounting copies routes eagerly and would silently drop anything registered afterwards.`,
          details: { operation, mountPrefix: prefix, sealedBy: 'mount' },
        }
      );
    }
    if (sealedBy === 'explicit') {
      throw new RouterError(`Cannot call ${operation} after the router has been sealed.`, {
        code: 'NR_APP_SEALED',
        fix: 'Register all routes, middleware, groups, and mounts before calling app.ready() / router.seal() or handling the first request.',
        details: { operation, sealedBy: 'explicit' },
      });
    }
  }

  private claimForMount(prefix: string, operation = 'router.mount()'): void {
    if (this._sealedBy === 'mount') return;
    this.assertMutable(operation);
    this._sealedBy = 'mount';
    this._sealMountPrefix = prefix;
  }

  private addRoute(
    method: HttpMethod,
    path: string,
    entries: RouteEntry[],
    middleware: Middleware[] = [],
    isAnyMethod = false,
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
    const origin = this.opts.captureOrigins ? captureSourceOrigin() : undefined;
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
          : undefined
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
      childrenCount: router.compileRoutes().length,
      ...(this.opts.captureOrigins ? { origin: captureSourceOrigin() } : {}),
    });
    const prevMountPrefix = this.activeMountPrefix;
    const prevMountOrdinal = this.activeMountOrdinal;
    const prevSealedBy = router._sealedBy;
    const prevSealMountPrefix = router._sealMountPrefix;
    const prevCopiedIntoParent = router._copiedIntoParent;
    router.claimForMount(displayPrefix);
    this.activeMountPrefix = displayPrefix;
    this.activeMountOrdinal = this.mountOrdinalCounter++;
    let copiedCount = 0;
    try {
      copyRoutes(router.root, prefix, [], router.routerMiddleware, (m, p, e, mw, innerMountPrefix) => {
        this.addRoute(m, p, e, mw, false, innerMountPrefix);
        copiedCount++;
      });
      router._copiedIntoParent = true;
      this.state.version++;
    } catch (err) {
      if (copiedCount === 0) {
        this.mounts.pop();
        router._sealedBy = prevSealedBy;
        router._sealMountPrefix = prevSealMountPrefix;
        router._copiedIntoParent = prevCopiedIntoParent;
      } else {
        router._copiedIntoParent = true;
        this.state.version++;
      }
      throw err;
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
    return this._sealedBy !== undefined;
  }

  seal(): this {
    this._sealedBy ??= 'explicit';
    return this;
  }

  [ROUTER_SEAL_CONTROL_KEY](): {
    seal: () => void;
    unseal: () => void;
    claimForMount: (prefix: string, operation?: string) => void;
    unclaimMount: () => void;
  } {
    return {
      seal: () => {
        this._sealedBy ??= 'explicit';
      },
      unseal: () => {
        this._sealedBy = undefined;
        this._sealMountPrefix = undefined;
        this._copiedIntoParent = false;
      },
      claimForMount: (prefix: string, operation?: string) => {
        this.claimForMount(prefix, operation);
      },
      unclaimMount: () => {
        if (this._sealedBy === 'mount' && !this._copiedIntoParent) {
          this._sealedBy = undefined;
          this._sealMountPrefix = undefined;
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
    if (this._sealedBy === 'mount') {
      const prefix = this._sealMountPrefix ?? '/';
      throw new RouterError(
        `Cannot call reset() on a router sealed by its mount at "${prefix}".`,
        {
          code: 'NR_APP_SEALED',
          fix: `Reset this router before app.route("${prefix}", router) / router.mount("${prefix}", router); the mount already copied its routes, so resetting would leave the parent pipeline pointing at discarded registrations.`,
          details: { operation: 'router.reset()', mountPrefix: prefix, sealedBy: 'mount' },
        }
      );
    }
    if (this._sealedBy === 'explicit') {
      throw new RouterError(
        'Cannot call reset() after the router has been sealed by the application boot.',
        {
          code: 'NR_APP_SEALED',
          fix: 'Reset a router before app.ready()/the first request. A sealed router is already mounted in a live application; resetting it would silently drop routes and security middleware from the running pipeline.',
          details: { operation: 'router.reset()', sealedBy: 'explicit' },
        }
      );
    }
    clearNode(this.root);
    this.staticRoutes.clear();
    this.state.staticGet?.clear();
    this.state.staticPost?.clear();
    this.routerMiddleware.length = 0;
    this.hasParamRoutes = false;
    this.state.hasParamRoutes = false;
    this.state.hasUnsafeStaticKey = false;
    this.mounts.length = 0;
    this.groups.length = 0;
    this.state.maxDepth = 0;
    this.state.walkPool = undefined;
    this.state.dodTable = undefined;
    this.state.version++;
    this.state.compiledRoutesCache = undefined;
    resetRouteIdTable(this.state.routeIds);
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
      routes: this.compileRoutes(),
    };
    return {
      providerId: 'nextrush.router',
      pkg: '@nextrush/router',
      version: '5.0.0',
      state: 'declared',
      data: snapshot,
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
