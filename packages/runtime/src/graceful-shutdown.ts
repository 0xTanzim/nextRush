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
  const stopped = stop().catch((): string => 'drained');
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timeoutId = setTimeout(() => {
      resolve('timeout');
    }, timeoutMs);
  });
  const outcome = await Promise.race([stopped, timeout]);
  clearTimeout(timeoutId);
  if (outcome === 'timeout') {
    await stop(true);
  }
  await closeApp();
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
    void runClose();
  };

  if (host?.once) for (const s of signals) host.once(s, onSignal);
  return runClose;
}
