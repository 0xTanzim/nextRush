/**
 * @nextrush/core - Application Class
 *
 * The Application class is the main entry point for NextRush.
 * It manages middleware registration, routing delegation, and lifecycle orchestration.
 *
 * See docs/RFC/class-runtime/005-plugin-system.md for the extension model.
 *
 * @packageDocumentation
 */

import type {
  Container,
  Context,
  Extension,
  Logger,
  Middleware,
  RouteEntry,
  Router,
  SecurityAuditCheck,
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
};

/**
 * The Application class
 *
 * @example
 * ```typescript
 * const app = createApp();
 *
 * app.use(async (ctx) => {
 *   ctx.json({ message: 'Hello World' });
 * });
 *
 * // Extensions (rare — long-lived services) are booted at ready(), which
 * // adapters call automatically before start().
 * app.extend(events());
 *
 * listen(app, { port: 8080 });
 * ```
 */
export class Application {
  private readonly middlewareStack: Middleware[] = [];
  private readonly securityAudits: SecurityAuditCheck[] = [];
  private readonly extensions: Extension<unknown>[] = [];
  private readonly extensionNames = new Set<string>();
  private readonly teardownUnits: TeardownUnit[] = [];
  private _closeStarted = false;
  private readonly decorations = new Set<string>();
  /** @internal */
  _errorHandler: ErrorHandler | null = null;

  readonly logger: Logger;
  readonly options: ApplicationOptions;

  private _isRunning = false;
  private _isReady = false;
  /** @internal */
  _routerMounted = false;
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
  }

  /** Check if running in production */
  get isProduction(): boolean {
    return this.options.env === 'production';
  }

  /** Check if app is running */
  get isRunning(): boolean {
    return this._isRunning;
  }

  /**
   * Whether a graceful shutdown is currently in progress — `true` from the
   * moment {@link close} begins tearing down until it completes.
   */
  get isDraining(): boolean {
    return this._closeStarted;
  }

  /** Check if app has been booted via ready() */
  get isReady(): boolean {
    return this._isReady;
  }

  /** Get middleware count */
  get middlewareCount(): number {
    return this.middlewareStack.length;
  }

  /**
   * Whether a request chain can finish without leaving work pending once the
   * route handler returns.
   */
  get syncDispatchSafe(): boolean {
    return this.middlewareStack.length === 1 && this.middlewareStack[0] === this._rootRoutesMiddleware;
  }

  /** Get registered extension count */
  get extensionCount(): number {
    return this.extensions.length;
  }

  private assertConfigurable(method: string): void {
    if (this._isReady || this._isRunning) {
      throw new Error(
        `Cannot call ${method}() after the app has booted. Cannot call ${method}() after application has booted or server has started — ` +
          `configuration is frozen`
      );
    }
  }

  /**
   * Register middleware function(s)
   *
   * @param middleware - Middleware function(s)
   * @returns this for chaining
   */
  use(...middleware: Middleware[]): this {
    this.assertConfigurable('use');
    for (const mw of middleware) {
      if (typeof mw !== 'function') {
        throw new TypeError('Middleware must be a function');
      }
      this.middlewareStack.push(mw);
      const audit = (mw as Partial<Record<typeof SECURITY_AUDIT, SecurityAuditCheck>>)[
        SECURITY_AUDIT
      ];
      if (typeof audit === 'function') {
        this.securityAudits.push(audit);
      }
    }
    return this;
  }

  /**
   * Mount a router at one or more path prefixes.
   *
   * @param path - A single path prefix or an array of prefixes (e.g. `['/api', '/v1']`).
   * @param router - Routable instance to mount.
   * @returns this for chaining.
   */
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
      throw new Error(
        'No router configured. Create your app with `createApp()` from `nextrush` ' +
          '(batteries-included), or pass one: `createApp({ router: createRouter() })`.'
      );
    }
    return this.router;
  }

  private _verb(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'all',
    path: string,
    entries: RouteEntry[]
  ): this {
    this.assertConfigurable(method);
    this.requireRouter()[method](path, ...entries);
    return this;
  }

  /** Register a GET route on the app-owned router. */
  get(path: string, ...entries: RouteEntry[]): this {
    return this._verb('get', path, entries);
  }

  /** Register a POST route on the app-owned router. */
  post(path: string, ...entries: RouteEntry[]): this {
    return this._verb('post', path, entries);
  }

  /** Register a PUT route on the app-owned router. */
  put(path: string, ...entries: RouteEntry[]): this {
    return this._verb('put', path, entries);
  }

  /** Register a PATCH route on the app-owned router. */
  patch(path: string, ...entries: RouteEntry[]): this {
    return this._verb('patch', path, entries);
  }

  /** Register a DELETE route on the app-owned router. */
  delete(path: string, ...entries: RouteEntry[]): this {
    return this._verb('delete', path, entries);
  }

  /** Register a HEAD route on the app-owned router. */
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

  /**
   * Set the application error handler. Replaces any previously set handler.
   */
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
        destroy: () => void | Promise<void>;
      };
      this.teardownUnits.push({
        name: extension.name,
        run: () => destroyableExtension.destroy(),
      });
    }
    return this as this & TDecorated;
  }

  /**
   * Boot the application: run every registered extension's `setup()` once, in
   * registration order, awaiting async setups. Idempotent — safe to call twice.
   */
  async ready(): Promise<this> {
    if (this._isReady) {
      return this;
    }

    this._readyPromise ??= (
      runApplicationBoot(this as unknown as ApplicationBootTarget) as unknown as Promise<this>
    ).catch((err: unknown) => {
      this._readyPromise = null;
      throw err;
    });
    return this._readyPromise;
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

  /**
   * Whether a decoration already occupies `name`.
   */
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
    if (!this._isReady) {
      if (this.router) {
        throw new Error(
          'callback() called before ready(); router is unmounted. Call `await app.ready()` or use listen(), serve(), or createHandler().'
        );
      }
      if (this.extensions.length > 0) {
        this.logger.warn(
          `callback() called before ready(): ${String(this.extensions.length)} extend() extension(s) not initialized. Call \`await app.ready()\`.`
        );
      }
    }

    return compileApplicationCallback(this.middlewareStack, this._rootRoutesMiddleware, this);
  }

  /**
   * Mark app as running and freeze configuration.
   */
  start(): void {
    this._isRunning = true;
  }

  /**
   * Register a teardown hook for a resource outside the extension system.
   */
  onClose(hook: () => void | Promise<void>): void {
    if (this._closeStarted) {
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

/**
 * Create a new Application instance
 *
 * @param options - Application options
 * @returns New Application instance
 */
export function createApp(options?: ApplicationOptions): Application {
  return new Application(options);
}
