/**
 * @nextrush/runtime - Shared graceful-shutdown signal wiring
 *
 * @packageDocumentation
 */

export interface GracefulShutdownOptions {
  /**
   * Signals that trigger the drain-and-exit sequence.
   * @default ['SIGTERM', 'SIGINT']
   */
  signals?: readonly NodeJS.Signals[];

  /**
   * Drain timeout in milliseconds for the signal-triggered path.
   */
  timeout?: number;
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
