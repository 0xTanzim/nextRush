/**
 * The structural slice of `Application` the gate needs.
 *
 * @remarks
 * Deliberately structural rather than `import type { Application }` from
 * `@nextrush/core`: this package depends on `@nextrush/errors` and
 * `@nextrush/types` only, and a core import would invert that direction. The type
 * parameter carries the handler type through, so callers get their own concrete
 * handler back with no cast.
 */
export interface BootableApp<THandler> {
  readonly isReady: boolean;

  ready(): Promise<unknown>;

  callback(): THandler;

  compileRunnerCallback?(): THandler;

  compile?(): { readonly syncDispatchSafe: boolean };

  start(): void;

  readonly isProduction: boolean;

  finalizeTelemetry?(ctx: unknown, statusCode: number, error?: unknown): void;
}

/** Options for {@link createBootGate}. */
export interface BootGateOptions {
  label: string;
  markRunning?: boolean;
  runnerManagedErrors?: boolean;
}

/** The boot barrier returned by {@link createBootGate}. */
export interface BootGate<THandler> {
  readonly handler: THandler | undefined;
  ensure(): Promise<THandler>;
}

const bootedApps = new WeakSet();
let hasBootedAnyApp = false;
let warnedBootReuse = false;

function warnOnAppReuse(app: BootableApp<unknown>, label: string): void {
  if (app.isProduction || warnedBootReuse || !hasBootedAnyApp || bootedApps.has(app)) {
    return;
  }
  warnedBootReuse = true;
  console.warn(
    `[nextrush/${label}] Multiple Application boots detected; instantiate createApp() once at module scope.`
  );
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
  let handler: THandler | undefined = app.isReady ? compileHandler(app, runnerManaged) : undefined;
  let bootPromise: Promise<THandler> | null = null;

  const ensure = (): Promise<THandler> => {
    if (handler !== undefined) {
      return Promise.resolve(handler);
    }
    bootPromise ??= app
      .ready()
      .then(() => {
        warnOnAppReuse(app, options.label);
        bootedApps.add(app);
        hasBootedAnyApp = true;

        const booted = compileHandler(app, runnerManaged);
        if (options.markRunning) {
          app.start();
        }
        handler = booted;
        return booted;
      })
      .catch((error: unknown) => {
        // Boot is retryable: a failed barrier must not poison every later request.
        bootPromise = null;
        throw error;
      });
    return bootPromise;
  };

  return {
    get handler(): THandler | undefined {
      return handler;
    },
    ensure,
  };
}
