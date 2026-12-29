import type {
  CompiledApp,
  Container,
  Context,
  Extension,
  HostInspectionPort,
  InlineRouteContract,
  Logger,
  Middleware,
  RouteEntry,
  Router,
  SecurityAuditCheck,
  TelemetryObserver,
} from '@nextrush/types';
import { NextRushError } from '@nextrush/errors';
import { HOST_INSPECTION_PORT } from '@nextrush/http-codec/symbols';
import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  OBSERVE_ATTACH_CAPABILITIES_KEY,
  OBSERVE_HANDLE_KEY,
  ROUTE_METADATA,
  SECURITY_AUDIT,
} from '@nextrush/stage-meta';
import { compileApp } from './compiler/compile-app';
import { requireCompilerPlugin } from './compiler/compiler-registry';
import type { PipelineSegment } from './compiler/pipeline-segments';
import type { PlanObserver } from './compiler/plan-builder';
import { assertCompilableRouter, matchingOptionsOf } from './compiler/router-options';
import {
  assertNotClosed,
  assertNotPoisoned,
  getActiveBootSetupScope,
  hasActiveBootSetupAls,
  runApplicationBoot,
  runApplicationShutdown,
  runExtensionTeardown,
  trySyncApplicationBoot,
  type ApplicationBootTarget,
  type ExtensionSetupScope,
  type RestartableLifecycleHooks,
} from './application-boot';
import { handleApplicationError } from './application-pipeline';
import type {
  ApplicationOptions,
  ErrorHandler,
  ListenCallback,
  Routable,
  TelemetryAttachment,
} from './application-types';
import {
  FLAG_CLOSED,
  FLAG_DRAINING,
  FLAG_READY,
  FLAG_RUNNING,
  FLAGS_FROZEN,
  NOOP_LOGGER,
  TeardownBlockedError,
  TeardownCycleError,
  TeardownTimeoutError,
  snapshotExtensionNeeds,
  validateMaxBodySize,
  validateProxyTrust,
  type CloseOptions,
  type TeardownBlockedReason,
  type TeardownRegistration,
  type TeardownRejectionPolicy,
} from './lifecycle';
import {
  claimRoutedRouter,
  diffRouterRoutes,
  mountAsApp,
  mountRouterToEntries,
  normalizeMountPrefix,
  releaseRoutedRouterClaim,
  type MountDeltaCollector,
  snapshotRouterRoutes,
  supportsMountDelta,
  tryDiffRouterRoutes,
} from './route-mount';

export {
  TeardownBlockedError,
  TeardownCycleError,
  TeardownTimeoutError,
  type ApplicationOptions,
  type CloseOptions,
  type ErrorHandler,
  type ListenCallback,
  type Routable,
  type TeardownBlockedReason,
  type TeardownRejectionPolicy,
  type TelemetryAttachment,
};

export interface CapabilityRegistry {
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
  get<T>(key: symbol | string): T | undefined;
  set(key: symbol | string, value: unknown): void;
  has(key: symbol | string): boolean;
  delete(key: symbol | string): boolean;
  clear(): void;
}

function createCapabilityRegistry(): CapabilityRegistry {
  const store = new Map<symbol | string, unknown>();
  return Object.freeze({
    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
    get<T>(key: symbol | string): T | undefined {
      return store.get(key) as T | undefined;
    },
    set(key: symbol | string, value: unknown): void {
      store.set(key, value);
    },
    has(key: symbol | string): boolean {
      return store.has(key);
    },
    delete(key: symbol | string): boolean {
      return store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  });
}

export interface ApplicationMountRecord {
  readonly prefix: string;
  readonly router: Routable;
  readonly state: import('@nextrush/types').KnowledgeState;
  readonly seq?: number;
  readonly baked?: boolean;
}

export interface ApplicationLedgerSnapshot {
  readonly middleware: readonly import('@nextrush/types').MiddlewareIdentity[];
  readonly mounts: readonly ApplicationMountRecord[];
}

function looksLikeInlineContract(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  try {
    if (ROUTE_METADATA in value || '~standard' in value) return false;
    return (
      'body' in value ||
      'query' in value ||
      'params' in value ||
      'headers' in value ||
      'response' in value ||
      'statusCode' in value ||
      'summary' in value ||
      'description' in value ||
      'tags' in value ||
      'deprecated' in value ||
      'visibility' in value ||
      'acceptQuery' in value ||
      'trace' in value ||
      'authPolicy' in value
    );
  } catch {
    return false;
  }
}

export class Application {
  /** @internal */
  readonly _segments: PipelineSegment[] = [];
  /** @internal */
  _ledgerSeq = 0;
  private readonly securityAudits: SecurityAuditCheck[] = [];
  private readonly extensions: Extension<unknown>[] = [];
  private readonly extensionNames = new Set<string>();
  private readonly teardownRegistrations: TeardownRegistration[] = [];
  private readonly decorations = new Set<string>();
  /** @internal */
  _errorHandler: ErrorHandler | null = null;
  /** @internal */
  _telemetryObserver: TelemetryObserver | undefined;
  /** @internal */
  _detachObserveCapabilities?: () => void;
  /** @internal */
  readonly _planObservers: PlanObserver[] = [];
  /** @internal */
  _runnerManagedErrors = false;
  private _inCompileRunner = false;
  /** @internal */
  _telemetryShutdownRegistered = false;
  /** @internal */
  readonly _bootSetupScopes: ExtensionSetupScope[] = [];
  /** @internal */
  readonly _extensionOwnedHooks = new Map<Extension<unknown>, (() => void | Promise<void>)[]>();

  /** @internal */
  get _activeBootExtensionName(): string | null {
    const scopes = this._bootSetupScopes;
    return scopes.length > 0 ? scopes[scopes.length - 1]!.extension.name : null;
  }

  readonly logger: Logger;
  readonly options: ApplicationOptions;
  readonly capabilities: CapabilityRegistry = createCapabilityRegistry();

  /** @internal */
  _flags = 0;
  /** @internal */
  _bootBaselines?: number[];
  /** @internal */
  _bootResiduePoisoned = false;
  /** @internal */
  _bootInProgress = false;
  /** @internal */
  _restartableHooks?: RestartableLifecycleHooks;
  /** @internal */
  _lifecycleEpoch = 0;
  private readonly _activeBoots = new Set<{ aborted: boolean }>();
  private _readyPromise: Promise<this> | null = null;
  private _closePromise: Promise<Error[]> | null = null;
  private _compiledApp?: CompiledApp;

  readonly router?: Router;

  readonly container?: Container;

  constructor(options: ApplicationOptions = {}) {
    const proxy = validateProxyTrust(options.proxy ?? false);
    validateMaxBodySize(options.maxBodySize);
    this.options = {
      env: options.env ?? 'development',
      proxy,
    };
    if (options.maxBodySize !== undefined) {
      this.options.maxBodySize = options.maxBodySize;
    }
    this.logger = options.logger ?? NOOP_LOGGER;
    if (options.router !== undefined) {
      assertCompilableRouter(options.router, 'createApp({ router })');
    }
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

  get isClosed(): boolean {
    return (this._flags & FLAG_CLOSED) !== 0;
  }

  get lifecycleEpoch(): number {
    return this._lifecycleEpoch;
  }

  get middlewareCount(): number {
    let count = 0;
    for (const seg of this._segments) {
      if (seg.kind === 'stage') count++;
    }
    return count;
  }

  get telemetryObserver(): TelemetryObserver | undefined {
    return this._telemetryObserver;
  }

  addPlanObserver(observer: PlanObserver): this {
    this.assertConfigurable('addPlanObserver');
    for (const existing of this._planObservers) {
      if (existing.name === observer.name) {
        throw new NextRushError(`Duplicate plan observer "${observer.name}" registered on application.`, {
          status: 500,
          code: 'NR_IR_PASS_FAILED',
          fix: `Give each plan observer a unique name (e.g. "${observer.name}#<id>").`,
        });
      }
    }
    this._compiledApp = undefined;
    this._planObservers.push(observer);
    return this;
  }

  setTelemetryObserver(observer: TelemetryObserver): this {
    assertNotClosed(this);
    assertNotPoisoned(this);
    if ((this._flags & FLAGS_FROZEN) !== 0) {
      throw new NextRushError(
        'Cannot attach telemetry observer after app.ready() or app.start() has been called (TELEMETRY_ALREADY_SEALED).',
        {
          code: 'TELEMETRY_ALREADY_SEALED',
          status: 500,
          fix: 'Call app.setTelemetryObserver(), app.use(telemetry), or createApp({ telemetry }) before app.ready() or app.start().',
        }
      );
    }
    const rawObserver: unknown = observer;
    if (rawObserver === null || typeof rawObserver !== 'object') {
      throw new NextRushError(
        'setTelemetryObserver() requires a non-null TelemetryObserver object.',
        {
          code: 'TELEMETRY_INVALID_OBSERVER',
          status: 400,
          fix: 'Pass a valid TelemetryObserver object (e.g. handle.observer or createTelemetry(...).observer).',
        }
      );
    }
    this._compiledApp = undefined;
    this._telemetryObserver = observer;
    this._detachObserveCapabilities?.();
    this._detachObserveCapabilities = undefined;
    const obsRec = observer as unknown as Partial<Record<symbol, unknown>>;
    const attachedHandle = obsRec[OBSERVE_HANDLE_KEY];
    if (attachedHandle !== undefined) {
      this.capabilities.set(OBSERVE_HANDLE_KEY, attachedHandle);
      const attachCaps = obsRec[OBSERVE_ATTACH_CAPABILITIES_KEY];
      if (typeof attachCaps === 'function') {
        const detach = (attachCaps as (caps: CapabilityRegistry) => unknown)(this.capabilities);
        if (typeof detach === 'function') {
          this._detachObserveCapabilities = detach as () => void;
        }
      }
    } else {
      this.capabilities.delete(OBSERVE_HANDLE_KEY);
    }
    if (typeof observer.mountEndpoints === 'function') {
      observer.mountEndpoints(this);
    }
    return this;
  }

  finalizeTelemetry(ctx: Context, statusCode: number, error?: unknown): void {
    this._compiledApp?.finalizeTelemetry?.(ctx, statusCode, error);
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
    assertNotClosed(this);
    assertNotPoisoned(this);
    if ((this._flags & FLAGS_FROZEN) !== 0) {
      throw new NextRushError(
        `Cannot call ${method}() after the app has booted or the server has started — configuration is frozen. Register it before ready() or listen().`,
        {
          code: 'APP_FROZEN',
        }
      );
    }
    this._compiledApp = undefined;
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
      const mwSym = mw as unknown as Partial<Record<symbol, unknown>>;
      const meta = mwSym[MIDDLEWARE_META] as import('@nextrush/types').MiddlewareMeta | undefined;
      const seq = ++this._ledgerSeq;
      this._segments.push({
        kind: 'stage',
        middleware: mw,
        seq,
        ...(meta?.category !== undefined ? { category: meta.category } : {}),
        ...(meta !== undefined ? { meta } : {}),
      });
      const detectedObserver = (mw as { readonly telemetryObserver?: TelemetryObserver }).telemetryObserver;
      if (detectedObserver !== undefined && this._telemetryObserver === undefined) {
        this.setTelemetryObserver(detectedObserver);
      }
      if (typeof detectedObserver?.shutdown === 'function') {
        const shutdown = () => detectedObserver.shutdown!();
        this._wireTelemetryShutdown(shutdown);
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
    if (typeof (router as unknown as { routes?: unknown } | null | undefined)?.routes !== 'function') {
      // ax-allow: web-spec
      throw new TypeError('app.route() requires a router with a routes() method');
    }
    assertCompilableRouter(router, 'app.route()');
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
      const rawPaths = Array.isArray(path) ? path : [path];
      const hasValidRawPaths =
        rawPaths.length > 0 && rawPaths.every((p) => typeof p === 'string' && p.length > 0);
      const specPrefixes = rawPaths.map((p) => normalizeMountPrefix(p as string));
      const seq = ++this._ledgerSeq;
      const mountState =
        typeof router === 'object' &&
        (matchingOptionsOf(router) !== undefined ||
          typeof (router as unknown as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER] === 'function')
          ? ('declared' as const)
          : ('unknown' as const);
      if (this._bootInProgress) {
        if (hasValidRawPaths) {
          for (const specPrefix of specPrefixes) {
            claimRoutedRouter(specPrefix, router, 'app.route()', this);
          }
        }
        this._segments.push({
          kind: 'baked-mount',
          prefixes: specPrefixes,
          mountPath: path,
          router,
          state: mountState,
          ...(hasValidRawPaths ? { claimedDuringBoot: true } : {}),
          seq,
        });
      } else {
        const useDelta = supportsMountDelta(this.router);
        const deltaCollector: MountDeltaCollector | undefined = useDelta
          ? { patterns: [] }
          : undefined;
        const beforeRouteByKey = useDelta
          ? undefined
          : snapshotRouterRoutes(this.router, 'app.route()');
        if (hasValidRawPaths) {
          for (const specPrefix of specPrefixes) {
            claimRoutedRouter(specPrefix, router, 'app.route()', this);
          }
        }
        const baked = {
          kind: 'baked-mount' as const,
          prefixes: specPrefixes,
          mountPath: path,
          router,
          state: mountState,
          applied: true,
          seq,
        };
        try {
          mountAsApp(this.router, path, router, this, deltaCollector);
          const delta =
            deltaCollector ?? diffRouterRoutes(this.router, beforeRouteByKey!, 'app.route()');
          this._segments.push({
            ...baked,
            patterns: delta.patterns,
            ...(delta.ordinals !== undefined ? { ordinals: delta.ordinals } : {}),
          });
        } catch (err) {
          const d =
            deltaCollector ?? tryDiffRouterRoutes(this.router, beforeRouteByKey!, 'app.route()');
          if (d === undefined || d.patterns.length > 0) {
            this._segments.push({
              ...baked,
              patterns: d?.patterns ?? [],
              ...(d?.ordinals !== undefined ? { ordinals: d.ordinals } : {}),
            });
          } else if (hasValidRawPaths) {
            for (const specPrefix of specPrefixes) {
              releaseRoutedRouterClaim(router, this, specPrefix);
            }
          }
          throw err;
        }
      }
      return this;
    }
    const mountState =
      typeof router === 'object' &&
      (matchingOptionsOf(router) !== undefined ||
        typeof (router as unknown as Partial<Record<symbol, unknown>>)[INSPECT_PROVIDER] === 'function')
        ? ('declared' as const)
        : ('unknown' as const);
    const mountedEntries = mountRouterToEntries(
      path,
      router,
      () => ++this._ledgerSeq
    );
    for (const entry of mountedEntries) {
      this._segments.push({
        kind: 'unbaked-mount',
        prefixes: [entry.prefix],
        middleware: entry.middleware,
        router,
        state: mountState,
        seq: entry.seq,
      });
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
    const expanded =
      entries.length > 0 && looksLikeInlineContract(entries[0])
        ? requireCompilerPlugin('inline route contracts').expandInlineContractEntries(entries)
        : (entries as RouteEntry[]);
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
    this._segments.push({ kind: 'error-marker', seq: ++this._ledgerSeq });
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
    const ownedCloseHooks: (() => void | Promise<void>)[] = [];
    this._extensionOwnedHooks.set(extension, ownedCloseHooks);
    this.teardownRegistrations.push({
      kind: 'extension',
      name: extension.name,
      needs: snapshotExtensionNeeds(extension.needs),
      extension,
      hasDestroy: typeof extension.destroy === 'function',
      run: (ctx) => runExtensionTeardown(this, extension, ctx, ownedCloseHooks),
      ownedCloseHooks,
    });
    return this as this & TDecorated;
  }

  /**
   * Synchronously boot a zero-extension application when no async boot or
   * shutdown is in progress. Returns false if async `ready()` is required.
   */
  trySyncBoot(): boolean {
    return trySyncApplicationBoot(this as unknown as ApplicationBootTarget);
  }

  /**
   * Boot the application: run every registered extension's `setup()` once, in
   * registration order, awaiting async setups. Idempotent — safe to call twice.
   */
  async ready(): Promise<this> {
    while (this._closePromise !== null) {
      const pending = this._closePromise;
      await pending.then(
        () => undefined,
        () => undefined
      );
      if (this._closePromise === pending) {
        this._closePromise = null;
        break;
      }
    }
    if ((this._flags & FLAG_READY) !== 0) return this;
    assertNotClosed(this);
    assertNotPoisoned(this);
    if (this._readyPromise !== null) return this._readyPromise;
    let resolveReady!: (value: this) => void;
    let rejectReady!: (reason: unknown) => void;
    const p = new Promise<this>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    this._readyPromise = p;
    const bootState = { aborted: false };
    this._activeBoots.add(bootState);
    (runApplicationBoot(this as unknown as ApplicationBootTarget) as unknown as Promise<this>).then(
      (value) => {
        this._activeBoots.delete(bootState);
        resolveReady(value);
      },
      (err: unknown) => {
        this._activeBoots.delete(bootState);
        if (this._readyPromise === p) {
          this._readyPromise = null;
        }
        rejectReady(err);
      }
    );
    return p;
  }

  [HOST_INSPECTION_PORT](): HostInspectionPort {
    const opts = matchingOptionsOf(this.router);
    return {
      routerOptions: {
        prefix: typeof opts?.prefix === 'string' ? opts.prefix : '',
        caseSensitive: opts?.caseSensitive === true,
        strict: opts?.strict === true,
        decode: opts?.decode ?? true,
      },
      telemetryObserver: this._telemetryObserver,
      getCompiledRoutes: () => (this._compiledApp ?? compileApp(this)).ir.routes,
      compileWithObservers: (extra, options) =>
        compileApp(this, {
          ...(extra !== undefined && extra.length > 0
            ? { extraObservers: extra as readonly PlanObserver[] }
            : {}),
          ...(options?.runnerManagedErrors !== undefined
            ? { runnerManagedErrors: options.runnerManagedErrors }
            : {}),
        }),
    };
  }

  [INSPECT_PROVIDER](): ApplicationLedgerSnapshot {
    const middleware: import('@nextrush/types').MiddlewareIdentity[] = [];
    const mounts: ApplicationMountRecord[] = [];
    for (const seg of this._segments) {
      if (seg.kind === 'stage') {
        const m = seg.meta;
        middleware.push(
          m?.name
            ? {
                name: m.name,
                ...(m.category ? { category: m.category } : {}),
                scope: 'global',
                state: 'declared',
                ...(m.origin ? { origin: m.origin } : {}),
                seq: seg.seq,
              }
            : { name: 'custom/unknown', scope: 'custom', state: 'unknown', seq: seg.seq }
        );
      } else if (seg.kind === 'baked-mount') {
        for (const prefix of seg.prefixes) {
          mounts.push({
            prefix,
            router: seg.router,
            state: seg.state ?? 'unknown',
            seq: seg.seq,
            baked: true,
          });
        }
      } else if (seg.kind === 'unbaked-mount') {
        for (const prefix of seg.prefixes) {
          mounts.push({
            prefix,
            router: seg.router,
            state: seg.state ?? 'unknown',
            seq: seg.seq,
          });
        }
      }
    }
    return { middleware, mounts };
  }

  hasDecorator(name: string): boolean {
    return this.decorations.has(name);
  }

  introspect(): import('@nextrush/types').AppIntrospection {
    return {
      router: this.router,
      container: this.container,
      isProduction: this.isProduction,
      ready: this.isReady,
      hasErrorHandler: this._errorHandler !== null,
      telemetryAttached: this._telemetryObserver !== undefined,
      extensionNames: Array.from(this.extensionNames),
      decorations: this.decorations,
    };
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
    assertNotClosed(this);
    assertNotPoisoned(this);
    if ((this._flags & FLAG_READY) === 0 && this.router) {
      throw new NextRushError(
        'compile() called before ready(); router unmounted — call await app.ready(), listen(), serve(), or createHandler().',
        {
          code: 'APP_NOT_READY',
        }
      );
    }
    return (this._compiledApp ??= compileApp(this));
  }

  callback(): (ctx: Context) => Promise<void> {
    const prev = this._runnerManagedErrors;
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
      return this._compileCallback();
    } finally {
      this._runnerManagedErrors = prev;
    }
  }

  private _compileCallback(): (ctx: Context) => Promise<void> {
    assertNotClosed(this);
    assertNotPoisoned(this);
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

    const compiled = (this._compiledApp ??= compileApp(this));
    // eslint-disable-next-line @typescript-eslint/unbound-method -- compiled.execute is a standalone dispatch closure
    return this._runnerManagedErrors ? compiled.execute : (compiled.dispatch ?? compiled.execute);
  }

  start(): void {
    assertNotClosed(this);
    assertNotPoisoned(this);
    this._flags |= FLAG_RUNNING;
  }

  onClose(hook: () => void | Promise<void>): void {
    if ((this._flags & FLAG_DRAINING) !== 0) {
      return;
    }
    const alsScope = getActiveBootSetupScope();
    if (alsScope?.target === (this as unknown as ApplicationBootTarget)) {
      if (alsScope.epoch !== this._lifecycleEpoch) {
        throw new NextRushError(
          `Application was closed while extension "${alsScope.extension.name}" was booting`,
          { code: 'APP_CLOSED_DURING_BOOT' }
        );
      }
      alsScope.ownedCloseHooks.push(hook);
      alsScope.hooks.push(hook);
      return;
    }
    if (!hasActiveBootSetupAls()) {
      const scopes = this._bootSetupScopes;
      if (scopes.length > 0) {
        const scope = scopes[scopes.length - 1]!;
        scope.ownedCloseHooks.push(hook);
        scope.hooks.push(hook);
        return;
      }
      for (const boot of this._activeBoots) {
        if (boot.aborted) {
          throw new NextRushError(
            'Application was closed while extension setup was running; cannot register onClose hook.',
            { code: 'APP_CLOSED_DURING_BOOT' }
          );
        }
      }
    }
    if ((this._flags & FLAG_CLOSED) !== 0) {
      return;
    }
    this.teardownRegistrations.push({ kind: 'barrier', name: 'onClose hook', run: hook });
  }

  /**
   * Graceful shutdown. Destroys extensions in dependency order and runs
   * top-level `onClose` hooks as reverse-registration barriers under one
   * shared monotonic deadline, isolating each unit's failures.
   */
  async close(options?: CloseOptions): Promise<Error[]> {
    if (this._closePromise !== null) return this._closePromise;
    if ((this._flags & FLAG_CLOSED) !== 0) return [];
    for (const boot of this._activeBoots) {
      boot.aborted = true;
    }
    const pending = runApplicationShutdown(
      this as unknown as ApplicationBootTarget,
      options
    );
    this._closePromise = pending;
    try {
      return await pending;
    } finally {
      if (this._closePromise === pending) {
        this._closePromise = null;
      }
    }
  }
}

export function createApp(options?: ApplicationOptions): Application {
  return new Application(options);
}
