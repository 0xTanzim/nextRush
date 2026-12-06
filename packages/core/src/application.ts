import type {
  Container,
  Context,
  Extension,
  Logger,
  Middleware,
  RouteEntry,
  Router,
  SecurityAuditCheck,
  TelemetryObserver,
  UniversalFetchHandler,
} from '@nextrush/types';
import { SECURITY_AUDIT } from '@nextrush/types';
import {
  getOrCreateFetchRunner,
  runApplicationBoot,
  runApplicationShutdown,
  type ApplicationBootTarget,
} from './application-boot';
import {
  compileApplicationCallback,
} from './application-pipeline';
import type {
  ApplicationOptions,
  ErrorHandler,
  ListenCallback,
  Routable,
  TelemetryAttachment,
} from './application-types';
import {
  NOOP_LOGGER,
  TeardownTimeoutError,
  validateProxyTrust,
  type CloseOptions,
  type TeardownUnit,
} from './lifecycle';
import { mountRouterToStack } from './route-mount';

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
const TELEMETRY_SHUTDOWN_KEY = Symbol.for('nr.telemetryShutdown');
const TELEMETRY_SHUTDOWN_TIMEOUT_MS = 2500;

function runBoundedTelemetryShutdown(shutdownFn: () => Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, TELEMETRY_SHUTDOWN_TIMEOUT_MS);
    if (typeof timer === 'object' && timer !== null && typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
  });
  return Promise.race([
    Promise.resolve().then(() => shutdownFn()),
    timeoutPromise,
  ]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

export class Application {
  private readonly middlewareStack: Middleware[] = [];
  private readonly securityAudits: SecurityAuditCheck[] = [];
  private readonly extensions: Extension<unknown>[] = [];
  private readonly extensionNames = new Set<string>();
  private readonly teardownUnits: TeardownUnit[] = [];
  private readonly decorations = new Set<string>();
  /** @internal */
  _errorHandler: ErrorHandler | null = null;
  /** @internal */
  _telemetryObserver: TelemetryObserver | undefined;
  private _telemetryShutdownRegistered = false;

  readonly logger: Logger;
  readonly options: ApplicationOptions;

  // Smi lifecycle bitmask: 1=running, 2=ready, 4=routerMounted, 8=closeStarted
  /** @internal */
  _flags = 0;
  private _rootRoutesMiddleware: Middleware | undefined;
  private _readyPromise: Promise<this> | null = null;
  private _closePromise: Promise<Error[]> | null = null;
  private _fetchRunner?: UniversalFetchHandler;

  /** The app-owned router (optional). Route methods delegate to it. */
  readonly router?: Router;

  /** The app-owned DI container (optional). Exposed to extensions and registrars. */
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
    return (this._flags & 1) !== 0;
  }

  get isDraining(): boolean {
    return (this._flags & 8) !== 0;
  }

  get isReady(): boolean {
    return (this._flags & 2) !== 0;
  }

  get middlewareCount(): number {
    return this.middlewareStack.length;
  }

  /**
   * Whether a request chain can finish without leaving work pending once the
   * route handler returns.
   */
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
    if ((this._flags & 2) !== 0) {
      const err = new Error(
        'Cannot attach telemetry observer after app.ready() has been called (TELEMETRY_ALREADY_SEALED).'
      ) as Error & { code: string };
      err.code = 'TELEMETRY_ALREADY_SEALED';
      throw err;
    }
    this._telemetryObserver = observer;
    return this;
  }

  private _wireTelemetryShutdown(shutdownFn: (() => Promise<void>) | undefined): void {
    if (shutdownFn === undefined || this._telemetryShutdownRegistered) {
      return;
    }
    this._telemetryShutdownRegistered = true;
    this.onClose(() => runBoundedTelemetryShutdown(shutdownFn));
  }

  private _attachTelemetry(attachment: TelemetryAttachment): void {
    if ('observer' in attachment && attachment.observer !== undefined) {
      this.setTelemetryObserver(attachment.observer);
      if (typeof attachment.shutdown === 'function') {
        this._wireTelemetryShutdown(() => attachment.shutdown!());
      }
      return;
    }
    this.setTelemetryObserver(attachment as TelemetryObserver);
  }

  get extensionCount(): number {
    return this.extensions.length;
  }

  private assertConfigurable(method: string): void {
    if ((this._flags & 3) !== 0) {
      throw new Error(
        `Cannot call ${method}() after the app has booted. Cannot call ${method}() after application has booted or server has started — configuration is frozen`
      );
    }
  }

  use(...middleware: Middleware[]): this {
    this.assertConfigurable('use');
    for (const mw of middleware) {
      if (typeof mw !== 'function') {
        throw new TypeError('Middleware must be a function');
      }
      this.middlewareStack.push(mw);
      const mwSym = mw as unknown as Partial<Record<symbol, unknown>>;
      const detectedObserver = mwSym[TELEMETRY_OBSERVER_KEY] as TelemetryObserver | undefined;
      if (detectedObserver !== undefined && this._telemetryObserver === undefined) {
        this.setTelemetryObserver(detectedObserver);
      }
      const detectedShutdown = mwSym[TELEMETRY_SHUTDOWN_KEY] as (() => Promise<void>) | undefined;
      if (typeof detectedShutdown === 'function') {
        this._wireTelemetryShutdown(detectedShutdown);
      }
      const audit = (mw as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
        SECURITY_AUDIT
      ];
      if (typeof audit === 'function') {
        this.securityAudits.push(audit);
      }
    }
    return this;
  }

  route(path: string | readonly string[], router: Routable): this {
    this.assertConfigurable('route');
    const rootMiddleware = mountRouterToStack(this.middlewareStack, path, router);
    if (rootMiddleware !== undefined) {
      this._rootRoutesMiddleware = rootMiddleware;
    }
    return this;
  }

  private requireRouter(): Router {
    if (!this.router) {
      throw new Error('No router configured; pass { router } or use createApp() from nextrush');
    }
    return this.router;
  }

  private _verb(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete' | 'query' | 'head' | 'all',
    path: string,
    entries: RouteEntry[]
  ): this {
    this.assertConfigurable(method);
    this.requireRouter()[method](path, ...entries);
    return this;
  }

  get(path: string, ...entries: RouteEntry[]): this {
    return this._verb('get', path, entries);
  }

  post(path: string, ...entries: RouteEntry[]): this {
    return this._verb('post', path, entries);
  }

  put(path: string, ...entries: RouteEntry[]): this {
    return this._verb('put', path, entries);
  }

  patch(path: string, ...entries: RouteEntry[]): this {
    return this._verb('patch', path, entries);
  }

  delete(path: string, ...entries: RouteEntry[]): this {
    return this._verb('delete', path, entries);
  }

  query(path: string, ...entries: RouteEntry[]): this {
    return this._verb('query', path, entries);
  }

  head(path: string, ...entries: RouteEntry[]): this {
    return this._verb('head', path, entries);
  }

  /**
   * Register a route for all HTTP methods on the app-owned router.
   *
   * @remarks
   * There is intentionally no `app.options()` verb method — it would collide
   * with the `app.options` configuration property.
   */
  all(path: string, ...entries: RouteEntry[]): this {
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
      throw new TypeError('Extension must have a setup() method');
    }
    if (this.extensionNames.has(extension.name)) {
      throw new Error(`Extension "${extension.name}" is already registered`);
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
    if ((this._flags & 2) !== 0) return this;
    return (this._readyPromise ??= (
      runApplicationBoot(this as unknown as ApplicationBootTarget) as unknown as Promise<this>
    ).catch((err: unknown) => {
      this._readyPromise = null;
      throw err;
    }));
  }

  /**
   * Instance-bound Universal Fetch handler.
   * Enables zero-boilerplate exports (`export default app;`) across Web Platform runtimes.
   */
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

  hasDecorator(name: string): boolean {
    return this.decorations.has(name);
  }

  /**
   * Create the request handler callback.
   *
   * The middleware stack is snapshot at call time — call `ready()` before
   * `callback()` so extension-registered middleware and the application's own
   * router are included.
   */
  callback(): (ctx: Context) => Promise<void> {
    if ((this._flags & 2) === 0) {
      if (this.router) {
        throw new Error(
          'callback() called before ready(); router unmounted — call await app.ready(), listen(), serve(), or createHandler().'
        );
      }
      if (this.extensions.length > 0) {
        this.logger.warn('callback() called before ready(): extend() extensions not initialized.');
      }
    }

    return compileApplicationCallback(this.middlewareStack, this._rootRoutesMiddleware, this);
  }

  start(): void {
    this._flags |= 1;
  }

  /**
   * Register a teardown hook for a resource outside the extension system.
   */
  onClose(hook: () => void | Promise<void>): void {
    if ((this._flags & 8) !== 0) {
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
