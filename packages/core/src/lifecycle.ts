/**
 * @nextrush/core - Application Lifecycle & Teardown Helpers
 *
 * Extracted from `application.ts` so the hot request-dispatch core stays compact
 * and boot/shutdown utilities live in their own focused module.
 *
 * @packageDocumentation
 */

import type { Extension, Logger, ProxyTrust } from '@nextrush/types';

/** No-op logger — default when no logger is configured */
export const NOOP_LOGGER: Logger = {
  error(..._args) {
    void _args;
  },
  warn(..._args) {
    void _args;
  },
  info(..._args) {
    void _args;
  },
  debug(..._args) {
    void _args;
  },
};

/**
 * Verify every extension's declared dependencies match a registered extension
 * name before any `setup()` executes, giving a distinct error for typos/missing
 * registrations vs out-of-order registrations.
 */
export function validateExtensionNeedsExist(extensions: readonly Extension<unknown>[]): void {
  const allNames = new Set(extensions.map((e) => e.name));
  for (const extension of extensions) {
    if (!extension.needs) continue;
    for (const dep of extension.needs) {
      if (!allNames.has(dep)) {
        throw new Error(
          `Extension "${extension.name}" needs "${dep}", but no extension named ` +
            `"${dep}" was ever registered.`
        );
      }
    }
  }
}

/**
 * Rejects the two unsafe `proxy` configurations at boot (RFC-030 §8.5):
 * `true` (equivalent to "trust everything," the SEC-01 vulnerability this
 * type exists to close) and `0` (a hop count that can never be satisfied,
 * so it always falls back — almost certainly not what was intended).
 */
export function validateProxyTrust(proxy: ProxyTrust): ProxyTrust {
  if ((proxy as unknown) === true) {
    throw new Error(
      "createApp({ proxy: true }) is no longer valid — trusting every proxy header lets a " +
        'remote client forge its own IP. Use `proxy: <hopCount>` (e.g. `proxy: 1` for one ' +
        "reverse proxy) or `proxy: ['<cidr>', ...]` (a list of trusted proxy IPs/ranges) instead."
    );
  }
  if (proxy === 0) {
    throw new Error(
      'createApp({ proxy: 0 }) trusts zero hops, which is the same as `proxy: false` but ' +
        'never falls back cleanly — use `proxy: false` to disable proxy trust, or a positive ' +
        'hop count to trust that many proxies.'
    );
  }
  return proxy;
}

/**
 * Options for {@link Application.close}.
 *
 * @see RFC-022 (`docs/RFC/class-runtime/022-bounded-teardown-lifecycle.md`) / ADR-0012.
 */
export interface CloseOptions {
  /**
   * Bound, in milliseconds, on total teardown time. Every teardown unit
   * (extension `destroy()`) races against this budget independently — a
   * unit that does not finish in time is reported as a {@link TeardownTimeoutError}
   * in the returned array, and never blocks `close()` past the budget.
   *
   * @remarks Omitted = unbounded, identical to calling `close()` with no
   * arguments today (`Promise.allSettled`, no timeout).
   */
  timeout?: number;
}

/**
 * Reported when a teardown unit (extension `destroy()`) does not settle
 * within the budget passed to {@link Application.close}. Named by the unit
 * so operators can see exactly which extension leaked past the shutdown
 * window (RFC-022 §8.5).
 */
export class TeardownTimeoutError extends Error {
  constructor(unitName: string, timeoutMs: number) {
    super(`Teardown unit "${unitName}" did not complete within ${String(timeoutMs)}ms`);
    this.name = 'TeardownTimeoutError';
  }
}

/**
 * One named, independently-runnable teardown unit — the uniform shape shared
 * by extension `destroy()`, class `onShutdown()` (bridged externally), and
 * `onClose` hooks (RFC-022 §7.3: "teardown becomes a flat list of
 * independently-isolated, budget-raced units").
 */
export interface TeardownUnit {
  readonly name: string;
  run(): void | Promise<void>;
}

/**
 * Run one teardown unit, isolated from every other unit's failure, optionally
 * racing it against `timeoutMs`. Resolves to `null` on success or an `Error`
 * describing the failure/timeout — never throws and never leaves the caller
 * waiting past the budget.
 */
export async function runTeardownUnit(unit: TeardownUnit, timeoutMs?: number): Promise<Error | null> {
  const settle = Promise.resolve()
    .then(() => unit.run())
    .then((): Error | null => null)
    .catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));

  if (timeoutMs === undefined) {
    return settle;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<Error>((resolve) => {
    timer = setTimeout(() => {
      resolve(new TeardownTimeoutError(unit.name, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([settle, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}
