import type { Context, Middleware, Next } from '@nextrush/types';
import { stampMiddlewareMeta } from '@nextrush/shared/executor';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';

import {
  DEFAULT_CHECK_TIMEOUT_MS,
  DEFAULT_LIVEZ_PATH,
  DEFAULT_READYZ_PATH,
  HTTP_OK,
  HTTP_SERVICE_UNAVAILABLE,
  STATUS_ERROR,
  STATUS_OK,
} from './constants';
import { HealthHttpError } from './errors';
import type { CheckFn, HealthInstance, HealthOptions } from './types';

const HTTP_METHOD_NOT_ALLOWED = 405;
const ALLOW_METHODS = 'GET, HEAD';

async function runCheckWithTimeout(check: CheckFn, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();

  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });

  const invocation = (async (): Promise<boolean> => {
    try {
      return await check(controller.signal);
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
  const results: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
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

  function rejectMethodNotAllowed(ctx: Context): void {
    ctx.set('Allow', ALLOW_METHODS);
    ctx.status = HTTP_METHOD_NOT_ALLOWED;
    ctx.json(
      new HealthHttpError(
        HTTP_METHOD_NOT_ALLOWED,
        'METHOD_NOT_ALLOWED',
        'Method Not Allowed',
        'Method Not Allowed',
      ).toJSON(),
    );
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
      if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
        rejectMethodNotAllowed(ctx);
        return RESOLVED_PROMISE;
      }
      respondLive(ctx);
      return RESOLVED_PROMISE;
    }

    if (ctx.path === readyzPath) {
      if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
        rejectMethodNotAllowed(ctx);
        return RESOLVED_PROMISE;
      }
      return respondReady(ctx);
    }

    return next();
  };

  stampMiddlewareMeta(middleware, { name: 'health', category: 'observability' });

  return { middleware, registerCheck };
}
