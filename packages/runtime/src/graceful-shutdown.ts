export interface GracefulShutdownOptions {
  signals?: readonly NodeJS.Signals[];

  timeout?: number;
}

export async function drainAndCloseServer(
  stop: (force?: boolean) => Promise<unknown>,
  closeApp: () => Promise<unknown>,
  timeoutMs: number,
  onStop?: () => void
): Promise<void> {
  onStop?.();
  const stopped = Promise.resolve()
    .then(() => stop())
    .then(
      () => ({ kind: 'drained' as const }),
      (error: unknown) => ({ kind: 'failed' as const, error })
    );
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ kind: 'timeout' }>((resolve) => {
    timeoutId = setTimeout(() => {
      resolve({ kind: 'timeout' });
    }, timeoutMs);
  });
  const outcome = await Promise.race([stopped, timeout]);
  clearTimeout(timeoutId);
  let failure: { error: unknown } | undefined =
    outcome.kind === 'failed' ? { error: outcome.error } : undefined;
  if (outcome.kind === 'timeout' || outcome.kind === 'failed') {
    try {
      await stop(true);
    } catch (forceError: unknown) {
      failure ??= { error: forceError };
    }
  }
  try {
    await closeApp();
  } catch (closeError: unknown) {
    failure ??= { error: closeError };
  }
  if (failure !== undefined) throw failure.error;
}

interface SignalHost {
  once(signal: string, listener: () => void): unknown;
  removeListener(signal: string, listener: () => void): unknown;
}

export function wireGracefulShutdown(
  gracefulShutdown: boolean | GracefulShutdownOptions | undefined,
  defaultTimeout: number,
  drain: (effectiveTimeout: number) => Promise<void>
): () => Promise<void> {
  if (!gracefulShutdown) return () => drain(defaultTimeout);

  const cfg = gracefulShutdown === true ? {} : gracefulShutdown;
  const signals = cfg.signals ?? ['SIGTERM', 'SIGINT'];
  const timeout = cfg.timeout ?? defaultTimeout;
  const host = (globalThis as { process?: SignalHost }).process;
  let pending: Promise<void> | undefined;

  const runClose = (): Promise<void> =>
    (pending ??= drain(timeout).finally(() => {
      if (host?.removeListener) for (const s of signals) host.removeListener(s, onSignal);
    }));

  const onSignal = (): void => {
    void runClose().catch((err: unknown) => {
      console.error('[nextrush] Graceful shutdown failed:', err);
    });
  };

  if (host?.once) for (const s of signals) host.once(s, onSignal);
  return runClose;
}
