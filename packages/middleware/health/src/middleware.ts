/**
 * @nextrush/health - Middleware
 *
 * Liveness and readiness endpoints for orchestrator probes.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Context, type Middleware, type Next } from '@nextrush/types';

import {
  DEFAULT_CHECK_TIMEOUT_MS,
  DEFAULT_LIVEZ_PATH,
  DEFAULT_READYZ_PATH,
  HTTP_OK,
  HTTP_SERVICE_UNAVAILABLE,
  STATUS_ERROR,
  STATUS_OK,
} from './constants';
import type { CheckFn, HealthInstance, HealthOptions } from './types';

async function runCheckWithTimeout(check: CheckFn, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = check.length > 0 ? new AbortController() : undefined;

  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      controller?.abort();
      resolve(false);
    }, timeoutMs);
  });

  const invocation = (async (): Promise<boolean> => {
    try {
      return await check(controller?.signal);
    } catch {
      return false;
    }
  })();

  try {
    return await Promise.race([invocation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function runAllChecks(
  checks: Map<string, CheckFn>,
  timeoutMs: number
): Promise<Record<string, boolean>> {
  const results: Record<string, boolean> = {};
  const tasks: Promise<void>[] = [];
  for (const [name, check] of checks) {
    tasks.push(
      runCheckWithTimeout(check, timeoutMs).then((ok) => {
        results[name] = ok;
      })
    );
  }
  await Promise.all(tasks);
  return results;
}

/**
 * Creates the health middleware plus its check registry.
 *
 * Mount the returned `middleware` with `app.use()`. It responds directly to
 * `livezPath` and `readyzPath` and calls `next()` for every other path.
 *
 * @param options - Configuration options.
 * @returns A {@link HealthInstance} — `{ middleware, registerCheck }`.
 *
 * @example Basic usage
 * ```ts
 * import { health } from '@nextrush/health';
 *
 * const { middleware, registerCheck } = health();
 * app.use(middleware);
 *
 * registerCheck('database', async () => {
 *   await db.ping();
 *   return true;
 * });
 * ```
 *
 * @example Custom paths and check timeout
 * ```ts
 * const { middleware, registerCheck } = health({
 *   livezPath: '/health/live',
 *   readyzPath: '/health/ready',
 *   checkTimeoutMs: 2000,
 * });
 * ```
 */
export function health(options: HealthOptions = {}): HealthInstance {
  const {
    livezPath = DEFAULT_LIVEZ_PATH,
    readyzPath = DEFAULT_READYZ_PATH,
    checkTimeoutMs = DEFAULT_CHECK_TIMEOUT_MS,
  } = options;

  const checks = new Map<string, CheckFn>();

  function registerCheck(name: string, check: CheckFn): void {
    checks.set(name, check);
  }

  function respondLive(ctx: Context): void {
    ctx.status = HTTP_OK;
    ctx.json({ status: STATUS_OK });
  }

  async function respondReady(ctx: Context): Promise<void> {
    const results = await runAllChecks(checks, checkTimeoutMs);
    const allPassed = Object.values(results).every(Boolean);

    ctx.status = allPassed ? HTTP_OK : HTTP_SERVICE_UNAVAILABLE;
    ctx.json({
      status: allPassed ? STATUS_OK : STATUS_ERROR,
      checks: results,
    });
  }

  const middleware: Middleware = (ctx: Context, next: Next) => {
    if (ctx.path === livezPath) {
      respondLive(ctx);
      return RESOLVED_PROMISE;
    }

    if (ctx.path === readyzPath) {
      return respondReady(ctx);
    }

    return next();
  };

  return { middleware, registerCheck };
}
