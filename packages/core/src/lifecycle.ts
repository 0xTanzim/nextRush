import { NextRushError, toError } from '@nextrush/errors';
import type { Extension, Logger, ProxyTrust } from '@nextrush/types';

const noop = (): void => undefined;

export const NOOP_LOGGER: Logger = {
  error: noop,
  warn: noop,
  info: noop,
  debug: noop,
};

export const FLAG_RUNNING = 1;
export const FLAG_READY = 2;
export const FLAG_ROUTER_MOUNTED = 4;
export const FLAG_DRAINING = 8;
export const FLAGS_FROZEN = FLAG_RUNNING | FLAG_READY;

export function validateExtensionNeedsExist(
  extensions: readonly Extension<unknown>[],
  allNames: ReadonlySet<string>
): void {
  for (const extension of extensions) {
    if (!extension.needs) continue;
    for (const dep of extension.needs) {
      if (!allNames.has(dep)) {
        throw new NextRushError(
          `Extension "${extension.name}" needs "${dep}", but no extension named "${dep}" was ever registered.`,
          { code: 'EXTENSION_MISSING_DEPENDENCY' }
        );
      }
    }
  }
}

export function validateMaxBodySize(maxBodySize: number | undefined): number | undefined {
  if (maxBodySize === undefined) return undefined;
  if (!Number.isSafeInteger(maxBodySize) || maxBodySize <= 0) {
    throw new NextRushError(
      `createApp({ maxBodySize: ${String(maxBodySize)} }) is invalid: use a positive integer number of bytes`,
      { code: 'INVALID_MAX_BODY_SIZE' }
    );
  }
  return maxBodySize;
}

export function validateProxyTrust(proxy: ProxyTrust): ProxyTrust {
  if ((proxy as unknown) === true) {
    throw new NextRushError(
      "createApp({ proxy: true }) is invalid: use proxy: <hopCount> or proxy: ['<cidr>', ...]",
      {
        code: 'INVALID_PROXY_TRUST',
      }
    );
  }
  if (proxy === 0) {
    throw new NextRushError(
      'createApp({ proxy: 0 }) trusts zero hops: use proxy: false or a positive hop count',
      {
        code: 'INVALID_PROXY_TRUST',
      }
    );
  }
  return proxy;
}

export interface CloseOptions {
  /**
   * Bound, in milliseconds, on total teardown time. Every teardown unit
   * (extension `destroy()`) races against this budget independently — a
   * unit that does not finish in time is reported as a {@link TeardownTimeoutError}
   * in the returned array, and never blocks `close()` past the budget.
   *
   * @remarks Omitted means unbounded.
   */
  timeout?: number;
}

export class TeardownTimeoutError extends Error {
  constructor(unitName: string, timeoutMs: number) {
    super(`Teardown unit "${unitName}" did not complete within ${String(timeoutMs)}ms`);
    this.name = 'TeardownTimeoutError';
  }
}

export interface TeardownUnit {
  readonly name: string;
  run(options?: CloseOptions): void | Promise<void>;
}

export async function runTeardownUnit(unit: TeardownUnit, timeoutMs?: number): Promise<Error | null> {
  const unitOptions = timeoutMs !== undefined ? { timeout: timeoutMs } : undefined;
  const settle = Promise.resolve()
    .then(() => unit.run(unitOptions))
    .then(
      (): Error | null => null,
      (err: unknown): Error => toError(err)
    );

  if (timeoutMs === undefined) {
    return settle;
  }

  const boundedMs = Number.isFinite(timeoutMs) ? Math.min(Math.max(0, timeoutMs), 2_147_483_647) : 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<Error>((resolve) => {
    timer = setTimeout(() => {
      resolve(new TeardownTimeoutError(unit.name, boundedMs));
    }, boundedMs);
  });

  try {
    return await Promise.race([settle, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}
