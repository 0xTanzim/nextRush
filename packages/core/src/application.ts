import type {
  CompiledApp,
  Container,
  Context,
  Extension,
  InlineRouteContract,
  Logger,
  Middleware,
  RouteEntry,
  Router,
  SecurityAuditCheck,
  TelemetryObserver,
  UniversalFetchHandler,
} from '@nextrush/types';
import { NextRushError } from '@nextrush/errors';
import {
  DISPATCH_SETTLED_SYNC,
  INSPECT_PROVIDER,
  RESOLVED_PROMISE,
  SECURITY_AUDIT,
  type DispatchMarkerCarrier,
} from '@nextrush/types';
import { compileApp, type CompilableApplication } from './compiler/compile-app';
import { expandInlineContractEntries } from './compiler/inline-contract';
import {
  getOrCreateFetchRunner,
  runApplicationBoot,
  runApplicationShutdown,
  type ApplicationBootTarget,
} from './application-boot';
import {
  compileApplicationCallback,
  handleApplicationError,
  type TelemetryCompilerFn,
} from './application-pipeline';
import type {
  ApplicationOptions,
  ErrorHandler,
  ListenCallback,
  Routable,
  TelemetryAttachment,
} from './application-types';
import {
  recordAppMiddleware,
  recordAppMount,
  type ApplicationLedgerSnapshot,
  type ApplicationMountRecord,
} from './ax-ledger';
import {
  FLAG_DRAINING,
  FLAG_READY,
  FLAG_RUNNING,
  FLAGS_FROZEN,
  NOOP_LOGGER,
  TeardownTimeoutError,
  validateProxyTrust,
  type CloseOptions,
  type TeardownUnit,
} from './lifecycle';
import { mountRouterToStack, normalizeMountPrefix } from './route-mount';

export {
  TeardownTimeoutError,
  type ApplicationOptions,
  type CloseOptions,
  type ErrorHandler,
  type ListenCallback,
  type Routable,
  type TelemetryAttachment,
};

const TELEMETRY_OBSERVER_KEY = Symbol.for('nr.telemetryObserver');
const TELEMETRY_COMPILER_KEY = Symbol.for('nr.telemetryCompiler');
const TELEMETRY_SHUTDOWN_KEY = Symbol.for('nr.telemetryShutdown');
const TELEMETRY_MOUNT_ENDPOINTS_KEY = Symbol.for('nr.telemetryMountEndpoints');

interface MatchingOptionsSnapshot {
  readonly prefix?: string;
  readonly caseSensitive?: boolean;
  readonly strict?: boolean;
  readonly decode?: boolean;
}

function matchingOptionsOf(target: unknown): MatchingOptionsSnapshot | undefined {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return undefined;
  }
  const provider = (target as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER];
  if (typeof provider !== 'function') return undefined;
  const fragment = (provider as () => { data?: MatchingOptionsSnapshot } | undefined).call(target);
  return fragment?.data;
}

export class Application {
  private readonly middlewareStack: Middleware[] = [];
  private readonly _mwLedger: import('@nextrush/types').MiddlewareIdentity[] = [];
  private readonly _mountLedger: ApplicationMountRecord[] = [];
  private _ledgerSeq = 0;
  private readonly securityAudits: SecurityAuditCheck[] = [];
  private readonly extensions: Extension<unknown>[] = [];
  private readonly extensionNames = new Set<string>();
  private readonly teardownUnits: TeardownUnit[] = [];
  private readonly decorations = new Set<string>();
  /** @internal */
  _errorHandler: ErrorHandler | null = null;
  /** @internal */
  _telemetryObserver: TelemetryObserver | undefined;
  /** @internal */
  _telemetryCompiler: TelemetryCompilerFn | undefined;
  /** @internal */
  _runnerManagedErrors = false;
  private _inCompileRunner = false;
  private _telemetryShutdownRegistered = false;

  readonly logger: Logger;
  readonly options: ApplicationOptions;

  /** @internal */
  _flags = 0;
  /** @internal */
  _bootBaselines?: number[];
  /** @internal */
  _lifecycleEpoch = 0;
  private _rootRoutesMiddleware: Middleware | undefined;
  /** @internal */
  _mountGuardSpecs: {
    readonly index: number;
    readonly prefixes: readonly string[];
    readonly patterns?: readonly string[];
  }[] = [];
  /** @internal */
  _mountGuardMiddlewareS: Middleware[] = [];
  private _readyPromise: Promise<this> | null = null;
  private _closePromise: Promise<Error[]> | null = null;
  private _fetchRunner?: UniversalFetchHandler;
  private _compiledApp?: CompiledApp;

  readonly router?: Router;

  readonly container?: Container;

  constructor(options: ApplicationOptions = {}) {
    const proxy = validateProxyTrust(options.proxy ?? false);
    this.options = {
      env: options.env ?? 'development',
      proxy,
      fetch: options.fetch,
    };
    this.logger = options.logger ?? NOOP_LOGGER;
    this.router = options.router;
    this.container = options.container;
    if (options.telemetry !== undefined) {
      this._attachTelemetry(options.telemetry);
    }
  }

  get isProduction(): boolean {
    return this.options.env === 'production';
  }

  get isRunning(): boolean {
    return (this._flags & FLAG_RUNNING) !== 0;
  }

  get isDraining(): boolean {
    return (this._flags & FLAG_DRAINING) !== 0;
  }

  get isReady(): boolean {
    return (this._flags & FLAG_READY) !== 0;
  }

  get middlewareCount(): number {
    return this.middlewareStack.length;
  }

  get syncDispatchSafe(): boolean {
    return (
      this._telemetryObserver === undefined &&
      this.middlewareStack.length === 1 &&
      this.middlewareStack[0] === this._rootRoutesMiddleware
    );
  }

  get telemetryObserver(): TelemetryObserver | undefined {
    return this._telemetryObserver;
  }

  setTelemetryObserver(observer: TelemetryObserver): this {
    if ((this._flags & FLAGS_FROZEN) !== 0) {
      const err = new Error(
        'Cannot attach telemetry observer after app.ready() or app.start() has been called (TELEMETRY_ALREADY_SEALED).'
      ) as Error & { code: string };
      err.code = 'TELEMETRY_ALREADY_SEALED';
      throw err;
    }
    this._telemetryObserver = observer;
    const obsSym = observer as unknown as Partial<Record<symbol, unknown>>;
    const compiler = obsSym[TELEMETRY_COMPILER_KEY] as TelemetryCompilerFn | undefined;
    if (typeof compiler === 'function') {
      this._telemetryCompiler = compiler;
    }
    const mountEndpoints = obsSym[TELEMETRY_MOUNT_ENDPOINTS_KEY] as ((app: Application) => void) | undefined;
    if (typeof mountEndpoints === 'function') {
      mountEndpoints(this);
    }
    return this;
  }

  private _wireTelemetryShutdown(shutdownFn: (() => Promise<void>) | undefined): void {
    if (shutdownFn === undefined || this._telemetryShutdownRegistered) return;
    this._telemetryShutdownRegistered = true;
    this.onClose(shutdownFn);
  }

  private _attachTelemetry(attachment: TelemetryAttachment): void {
    if ('observer' in attachment) {
      this.setTelemetryObserver(attachment.observer);
      if (typeof attachment.shutdown === 'function') {
        const shutdownFn = attachment.shutdown;
        this._wireTelemetryShutdown(() => shutdownFn());
      }
      return;
    }
    this.setTelemetryObserver(attachment);
  }

  get extensionCount(): number {
    return this.extensions.length;
  }

  private assertConfigurable(method: string): void {
    this._compiledApp = undefined;
    if ((this._flags & FLAGS_FROZEN) !== 0) {
      throw new NextRushError(
        `Cannot call ${method}() after the app has booted or the server has started — configuration is frozen. Register it before ready() or listen().`,
        {
          code: 'APP_FROZEN',
        }
      );
    }
  }

  use(...middleware: Middleware[]): this {
    this.assertConfigurable('use');
    for (const mw of middleware) {
      if (typeof mw !== 'function') {
        // ax-allow: web-spec
        throw new TypeError('Middleware must be a function');
      }
    }
    for (const mw of middleware) {
      this.middlewareStack.push(mw);
      recordAppMiddleware(this._mwLedger, mw, ++this._ledgerSeq);
      const mwSym = mw as unknown as Partial<Record<symbol, unknown>>;
      const detectedObserver = mwSym[TELEMETRY_OBSERVER_KEY] as TelemetryObserver | undefined;
      if (detectedObserver !== undefined && this._telemetryObserver === undefined) {
        const compiler = mwSym[TELEMETRY_COMPILER_KEY] as TelemetryCompilerFn | undefined;
        if (typeof compiler === 'function') {
          this._telemetryCompiler = compiler;
        }
        this.setTelemetryObserver(detectedObserver);
      }
      const detectedShutdown = mwSym[TELEMETRY_SHUTDOWN_KEY] as (() => Promise<void>) | undefined;
      if (typeof detectedShutdown === 'function') {
        this._wireTelemetryShutdown(detectedShutdown);
      }
      const audit = mwSym[SECURITY_AUDIT] as SecurityAuditCheck | undefined;
      if (typeof audit === 'function') {
        this.securityAudits.push(audit);
      }
    }
    return this;
  }

  route(path: string | readonly string[], router: Routable): this {
    this.assertConfigurable('route');
    const childOptions = matchingOptionsOf(router);
    const parentOptions = this.router !== undefined ? matchingOptionsOf(this.router) : undefined;
    const optionsDiffer =
      parentOptions !== undefined &&
      ((parentOptions.prefix ?? '') !== '' ||
        (childOptions !== undefined &&
          (childOptions.caseSensitive !== parentOptions.caseSensitive ||
            childOptions.strict !== parentOptions.strict ||
            (childOptions.decode ?? true) !== (parentOptions.decode ?? true))));
    if (
      this.router !== undefined &&
      !optionsDiffer &&
      typeof this.router.mount === 'function' &&
      typeof (router as unknown as { compileRoutes?: unknown }).compileRoutes === 'function'
    ) {
      const beforeKeys =
        typeof this.router.compileRoutes === 'function'
          ? new Set(this.router.compileRoutes().map((r) => `${r.method} ${r.pattern}`))
          : undefined;
      const specIndex = this.middlewareStack.length;
      const specPrefixes = (Array.isArray(path) ? path : [path]).map((p) =>
        normalizeMountPrefix(p as string)
      );
      this.router.mount(path, router as unknown as Router);
      if (beforeKeys !== undefined && typeof this.router.compileRoutes === 'function') {
        const patterns = this.router
          .compileRoutes()
          .filter((r) => !beforeKeys.has(`${r.method} ${r.pattern}`))
          .map((r) => `${r.method} ${r.pattern}`);
        this._mountGuardSpecs.push({ index: specIndex, prefixes: specPrefixes, patterns });
      } else {
        this._mountGuardSpecs.push({ index: specIndex, prefixes: specPrefixes });
      }
      if (Array.isArray(path)) {
        for (const p of path as readonly string[]) {
          recordAppMount(this._mountLedger, normalizeMountPrefix(p), router, { seq: ++this._ledgerSeq, baked: true });
        }
      } else {
        recordAppMount(this._mountLedger, normalizeMountPrefix(path as string), router, { seq: ++this._ledgerSeq, baked: true });
      }
      return this;
    }
    const rootMiddleware = mountRouterToStack(
      this.middlewareStack,
      path,
      router,
      this._mountLedger
    );
    if (rootMiddleware !== undefined) {
      this._rootRoutesMiddleware = rootMiddleware;
    }
    return this;
  }

  private requireRouter(): Router {
    if (!this.router) {
      throw new NextRushError('No router configured; pass { router } or use createApp() from nextrush', {
        code: 'NO_ROUTER_CONFIGURED',
      });
    }
    return this.router;
  }

  private _verb(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete' | 'query' | 'head' | 'all',
    path: string,
    entries: (RouteEntry | InlineRouteContract)[]
  ): this {
    this.assertConfigurable(method);
    const expanded = expandInlineContractEntries(entries);
    this.requireRouter()[method](path, ...expanded);
    return this;
  }

  get(path: string, ...entries: RouteEntry[]): this;
  get(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  get(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('get', path, entries);
  }

  post(path: string, ...entries: RouteEntry[]): this;
  post(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  post(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('post', path, entries);
  }

  put(path: string, ...entries: RouteEntry[]): this;
  put(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  put(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('put', path, entries);
  }

  patch(path: string, ...entries: RouteEntry[]): this;
  patch(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  patch(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('patch', path, entries);
  }

  delete(path: string, ...entries: RouteEntry[]): this;
  delete(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  delete(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('delete', path, entries);
  }

  query(path: string, ...entries: RouteEntry[]): this;
  query(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  query(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('query', path, entries);
  }

  head(path: string, ...entries: RouteEntry[]): this;
  head(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  head(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('head', path, entries);
  }

  /**
   * Register a route for all HTTP methods on the app-owned router.
   *
   * @remarks
   * There is intentionally no `app.options()` verb method — it would collide
   * with the `app.options` configuration property.
   */
  all(path: string, ...entries: RouteEntry[]): this;
  all(path: string, contract: InlineRouteContract, ...entries: RouteEntry[]): this;
  all(path: string, ...entries: (RouteEntry | InlineRouteContract)[]): this {
    return this._verb('all', path, entries);
  }

  setErrorHandler(handler: ErrorHandler): this {
    this.assertConfigurable('setErrorHandler');
    this._errorHandler = handler;
    return this;
  }

  /**
   * Register an extension. Queues it — `setup()` runs later, at `ready()`,
   * in registration order. Synchronous and chainable.
   */
  extend<TDecorated = Record<string, never>>(
    extension: Extension<TDecorated>
  ): this & TDecorated {
    this.assertConfigurable('extend');
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive validation of external input
    if (!extension || typeof extension.setup !== 'function') {
      // ax-allow: web-spec
      throw new TypeError('Extension must have a setup() method');
    }
    if (this.extensionNames.has(extension.name)) {
      throw new NextRushError(`Extension "${extension.name}" is already registered`, {
        code: 'EXTENSION_ALREADY_REGISTERED',
      });
    }
    this.extensionNames.add(extension.name);
    this.extensions.push(extension);
    if (typeof extension.destroy === 'function') {
      const destroyableExtension = extension as Extension<TDecorated> & {
        destroy: (options?: CloseOptions) => void | Promise<void>;
      };
      this.teardownUnits.push({
        name: extension.name,
        run: (opts) => destroyableExtension.destroy(opts),
      });
    }
    return this as this & TDecorated;
  }

  /**
   * Boot the application: run every registered extension's `setup()` once, in
   * registration order, awaiting async setups. Idempotent — safe to call twice.
   */
  async ready(): Promise<this> {
    if ((this._flags & FLAG_READY) !== 0) return this;
    return (this._readyPromise ??= (
      runApplicationBoot(this as unknown as ApplicationBootTarget) as unknown as Promise<this>
    ).catch((err: unknown) => {
      this._readyPromise = null;
      throw err;
    }));
  }

  public readonly fetch: UniversalFetchHandler = (
    request: Request,
    envOrServerOrInfoOrCtx?: unknown,
    executionCtx?: unknown
  ): Response | Promise<Response> => {
    return (this._fetchRunner ?? getOrCreateFetchRunner(this as unknown as ApplicationBootTarget))(
      request,
      envOrServerOrInfoOrCtx,
      executionCtx
    );
  };

  async request(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    let req: Request;
    if (input instanceof Request) {
      req = init !== undefined ? new Request(input, init) : input;
    } else if (input instanceof URL) {
      req = new Request(input.href, init);
    } else {
      const url =
        input.startsWith('http://') || input.startsWith('https://')
          ? input
          : new URL(input, 'http://localhost').href;
      req = new Request(url, init);
    }
    return await this.fetch(req);
  }

  [INSPECT_PROVIDER](): ApplicationLedgerSnapshot {
    return { middleware: [...this._mwLedger], mounts: [...this._mountLedger] };
  }

  hasDecorator(name: string): boolean {
    return this.decorations.has(name);
  }

  formatDispatchError(error: unknown, ctx: Context): Promise<void> {
    return handleApplicationError(this, error, ctx);
  }

  /**
   * Create the request handler callback.
   *
   * The middleware stack is snapshot at call time — call `ready()` before
   * `callback()` so extension-registered middleware and the application's own
   * router are included.
   */
  compile(): CompiledApp {
    if ((this._flags & FLAG_READY) === 0 && this.router) {
      throw new NextRushError(
        'compile() called before ready(); router unmounted — call await app.ready(), listen(), serve(), or createHandler().',
        {
          code: 'APP_NOT_READY',
        }
      );
    }
    return (this._compiledApp ??= compileApp(this as unknown as CompilableApplication));
  }

  callback(): (ctx: Context) => Promise<void> {
    const prev = this._runnerManagedErrors;
    this._runnerManagedErrors = false;
    try {
      return this._compileCallback();
    } finally {
      this._runnerManagedErrors = prev;
    }
  }

  compileRunnerCallback(): (ctx: Context) => Promise<void> {
    const prev = this._runnerManagedErrors;
    this._runnerManagedErrors = true;
    try {
      if (!this._inCompileRunner && this.callback !== Application.prototype.callback) {
        this._inCompileRunner = true;
        try {
          return this.callback();
        } finally {
          this._inCompileRunner = false;
        }
      }
      const compiledDispatch = this._tryCompiledDispatch();
      if (compiledDispatch !== undefined) return compiledDispatch;
      return this._compileCallback();
    } finally {
      this._runnerManagedErrors = prev;
    }
  }

  private _tryCompiledDispatch(): ((ctx: Context) => Promise<void>) | undefined {
    if (this._inCompileRunner || this.router === undefined) return undefined;
    if (this._mountGuardSpecs.length > 0) return undefined;
    this._inCompileRunner = true;
    let compiled: CompiledApp;
    try {
      compiled = this.compile();
    } catch {
      return undefined;
    } finally {
      this._inCompileRunner = false;
    }
    const matcher = compiled.matcher;
    if (matcher === null) return undefined;
    if (compiled.hasTelemetry) return undefined;
    if (compiled.ir.routes.length === 0) return undefined;
    return (ctx: Context): Promise<void> => {
      const rawPath = ctx.path;
      const matched = matcher.match(ctx.method, rawPath);
      if (matched !== null) {
        ctx.params = matched.params;
        if (matched.path !== undefined && matched.path !== rawPath) {
          (ctx as { originalPath: string }).originalPath = rawPath;
          (ctx as { path: string }).path = matched.path;
        }
        const prefix = matched.route.mountPrefix;
        let outerPath: string | undefined;
        if (prefix !== undefined && prefix !== '/') {
          const folded = prefix.toLowerCase();
          const current = ctx.path;
          if (
            current.length >= folded.length &&
            current.slice(0, folded.length).toLowerCase() === folded &&
            (current.length === folded.length || current.charCodeAt(folded.length) === 0x2f)
          ) {
            if (ctx.originalPath === current) {
              (ctx as { originalPath: string }).originalPath = current;
            }
            outerPath = current;
            (ctx as { path: string }).path = current.slice(folded.length) || '/';
          }
        }
        const restorePath = (): void => {
          if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        };
        try {
          const result = compiled.executeRoute(matched.route, ctx);
          if (result === RESOLVED_PROMISE) {
            restorePath();
            return result;
          }
          return result.then(
            () => restorePath(),
            (err: unknown) => {
              restorePath();
              throw err;
            }
          );
        } catch (err) {
          restorePath();
          throw err;
        }
      }
      if (matcher.isRejectedPath?.(rawPath) === true) {
        ctx.status = 400;
        (ctx as { originalPath: string }).originalPath = rawPath;
        (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
        return RESOLVED_PROMISE;
      }
      if (ctx.status === 200) {
        (ctx as { _routeMiss404?: boolean })._routeMiss404 = true;
      }
      ctx.status = 404;
      return compiled.executeFallback(ctx);
    };
  }

  private _compileCallback(): (ctx: Context) => Promise<void> {
    if ((this._flags & FLAG_READY) === 0) {
      if (this.router) {
        throw new NextRushError(
          'callback() called before ready(); router unmounted — call await app.ready(), listen(), serve(), or createHandler().',
          {
            code: 'APP_NOT_READY',
          }
        );
      }
      if (this.extensions.length > 0) {
        this.logger.warn('callback() called before ready(): extend() extensions not initialized.');
      }
    }

    return compileApplicationCallback(this.middlewareStack, this._rootRoutesMiddleware, this);
  }

  start(): void {
    this._flags |= FLAG_RUNNING;
  }

  onClose(hook: () => void | Promise<void>): void {
    if ((this._flags & FLAG_DRAINING) !== 0) {
      return;
    }
    this.teardownUnits.push({ name: 'onClose hook', run: hook });
  }

  /**
   * Graceful shutdown. Destroys extensions and runs `onClose` hooks in reverse
   * registration order, each isolated from the others' failures.
   */
  async close(options?: CloseOptions): Promise<Error[]> {
    this._closePromise ??= runApplicationShutdown(
      this as unknown as ApplicationBootTarget,
      options
    );
    return this._closePromise;
  }
}

export function createApp(options?: ApplicationOptions): Application {
  return new Application(options);
}
