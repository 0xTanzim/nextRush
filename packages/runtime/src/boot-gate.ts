/** Structural slice of `Application`; avoids importing `@nextrush/core` and inverting package direction. */
export interface BootableApp<THandler> {
  readonly isReady: boolean;

  ready(): Promise<unknown>;

  trySyncBoot?(): boolean;

  callback(): THandler;

  compileRunnerCallback?(): THandler;

  compile?(): { readonly syncDispatchSafe: boolean };

  start(): void;

  readonly isProduction: boolean;

  finalizeTelemetry?(ctx: unknown, statusCode: number, error?: unknown): void;

  readonly _lifecycleEpoch?: number;
}

export interface BootGateOptions {
  label: string;
  markRunning?: boolean;
  runnerManagedErrors?: boolean;
}

export interface BootGate<THandler> {
  readonly handler: THandler | undefined;
  trySync(): THandler | undefined;
  ensure(): Promise<THandler>;
}

interface BootLabelState {
  readonly booted: WeakSet<object>;
  hasBooted: boolean;
  warned: boolean;
}

const MAX_BOOT_LABELS = 64;
const bootStateByLabel = new Map<string, BootLabelState>();

function getBootLabelState(label: string): BootLabelState {
  let state = bootStateByLabel.get(label);
  if (state !== undefined) return state;
  if (bootStateByLabel.size >= MAX_BOOT_LABELS) {
    const oldest = bootStateByLabel.keys().next().value;
    if (oldest !== undefined) bootStateByLabel.delete(oldest);
  }
  state = { booted: new WeakSet<object>(), hasBooted: false, warned: false };
  bootStateByLabel.set(label, state);
  return state;
}

function warnOnAppReuse(app: BootableApp<unknown>, label: string): void {
  if (app.isProduction) return;
  const state = getBootLabelState(label);
  if (!state.warned && state.hasBooted && !state.booted.has(app)) {
    state.warned = true;
    console.warn(
      `[nextrush/${label}] Multiple Application boots detected; instantiate createApp() once at module scope.`
    );
  }
  state.booted.add(app);
  state.hasBooted = true;
}

export function resetBootGateDiagnostics(label?: string): void {
  if (label !== undefined) {
    bootStateByLabel.delete(label);
    return;
  }
  bootStateByLabel.clear();
}

function compileHandler<THandler>(app: BootableApp<THandler>, runnerManaged: boolean): THandler {
  if (app.compileRunnerCallback !== undefined && Object.hasOwn(app, 'compileRunnerCallback')) {
    return app.compileRunnerCallback();
  }
  if (!runnerManaged || app.compileRunnerCallback === undefined || Object.hasOwn(app, 'callback')) {
    return app.callback();
  }
  return app.compileRunnerCallback();
}

export function createBootGate<THandler>(
  app: BootableApp<THandler>,
  options: BootGateOptions
): BootGate<THandler> {
  const runnerManaged = options.runnerManagedErrors === true;
  let bootedEpoch: number | undefined = app._lifecycleEpoch;
  let bootedReady = app.isReady;
  let handler: THandler | undefined = app.isReady ? compileHandler(app, runnerManaged) : undefined;
  let bootPromise: Promise<THandler> | null = null;

  const invalidateIfStale = (): void => {
    if (handler === undefined) return;
    const epochChanged = bootedEpoch !== undefined && app._lifecycleEpoch !== bootedEpoch;
    const becameUnready = bootedReady && !app.isReady;
    if (epochChanged || becameUnready) {
      handler = undefined;
      bootPromise = null;
      bootedEpoch = app._lifecycleEpoch;
      bootedReady = app.isReady;
    }
  };

  const ensure = (): Promise<THandler> => {
    invalidateIfStale();
    if (handler !== undefined) {
      return Promise.resolve(handler);
    }
    bootPromise ??= app
      .ready()
      .then(() => {
        warnOnAppReuse(app, options.label);

        const booted = compileHandler(app, runnerManaged);
        if (options.markRunning) {
          app.start();
        }
        handler = booted;
        bootedEpoch = app._lifecycleEpoch;
        bootedReady = app.isReady;
        return booted;
      })
      .catch((error: unknown) => {
        // Boot is retryable: a failed barrier must not poison every later request.
        bootPromise = null;
        throw error;
      });
    return bootPromise;
  };

  const trySync = (): THandler | undefined => {
    invalidateIfStale();
    if (handler !== undefined) return handler;
    if (app.trySyncBoot?.() !== true) return undefined;
    warnOnAppReuse(app, options.label);
    const booted = compileHandler(app, runnerManaged);
    if (options.markRunning) {
      app.start();
    }
    handler = booted;
    bootedEpoch = app._lifecycleEpoch;
    bootedReady = app.isReady;
    return booted;
  };

  return {
    get handler(): THandler | undefined {
      invalidateIfStale();
      return handler;
    },
    trySync,
    ensure,
  };
}
