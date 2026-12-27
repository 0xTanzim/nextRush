import { createFetchHandler as createEdgeFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import type { Application } from '@nextrush/core';
import { NextRushError, toError } from '@nextrush/errors';
import type { AppSource, EventMapper, ServerlessAdapterOptions, ServerlessHandler } from './types';

function resolveMapper<Event, Result, Ctx>(
  mappers: readonly EventMapper<Event, Result, Ctx>[],
  provider: string | undefined,
  event: Event
): EventMapper<Event, Result, Ctx> {
  if (provider !== undefined) {
    const explicit = mappers.find((m) => m.name === provider);
    if (explicit === undefined) {
      throw new NextRushError(
        `[nextrush/serverless] No EventMapper named "${provider}" in the adapter's mappers. Registered: ${mappers.map((m) => m.name).join(', ') || '(none)'}.`,
        { code: 'SERVERLESS_MAPPER_NOT_FOUND', status: 500 }
      );
    }
    return explicit;
  }
  for (const m of mappers) {
    if (m.detect?.(event) === true) return m;
  }
  throw new NextRushError(
    `[nextrush/serverless] No EventMapper matched the event via detect(). Set an explicit "provider" or add a mapper with a detect() that recognizes it. Registered: ${mappers.map((m) => m.name).join(', ') || '(none)'}.`,
    { code: 'SERVERLESS_MAPPER_NOT_DETECTED', status: 500 }
  );
}

export class ServerlessWaitTracker implements EdgeExecutionContext {
  tracked: Promise<unknown>[] | undefined = undefined;

  waitUntil(promise: Promise<unknown>): void {
    const guarded = promise.catch((err: unknown) => {
      console.error('[nextrush/serverless] waitUntil task rejected:', err);
    });
    (this.tracked ??= []).push(guarded);
  }
}

const MAX_WAIT_UNTIL_TIMEOUT_MS = 2_147_483_647;

export async function drainTrackedWaitUntils<Result>(
  result: Result,
  trackedTasks: Promise<unknown>[],
  platformCtx: unknown,
  waitUntilTimeoutMs = 5000
): Promise<Result> {
  const lambdaRemainingMs =
    typeof (platformCtx as { getRemainingTimeInMillis?: () => number } | null | undefined)
      ?.getRemainingTimeInMillis === 'function'
      ? (platformCtx as { getRemainingTimeInMillis: () => number }).getRemainingTimeInMillis() - 500
      : undefined;

  const boundedWaitMs =
    waitUntilTimeoutMs === Infinity
      ? MAX_WAIT_UNTIL_TIMEOUT_MS
      : Number.isFinite(waitUntilTimeoutMs)
        ? Math.min(Math.max(0, waitUntilTimeoutMs), MAX_WAIT_UNTIL_TIMEOUT_MS)
        : 0;

  const maxWaitMs =
    lambdaRemainingMs !== undefined
      ? Math.max(0, Math.min(lambdaRemainingMs, boundedWaitMs))
      : boundedWaitMs;

  if (maxWaitMs > 0) {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise((resolve) => {
      timerId = setTimeout(resolve, maxWaitMs);
      if (typeof (timerId as { unref?: () => void } | null | undefined)?.unref === 'function') {
        (timerId as { unref: () => void }).unref();
      }
    });

    await Promise.race([Promise.allSettled(trackedTasks), timeoutPromise]).finally(() => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    });
  }
  return result;
}

function finishServerlessResult<Event, Result, Ctx>(
  response: Response,
  mapper: EventMapper<Event, Result, Ctx>,
  event: Event,
  tracker: ServerlessWaitTracker,
  platformCtx: Ctx | undefined,
  waitUntilTimeout?: number
): Result | Promise<Result> {
  const out = mapper.fromResponse(response, event);
  const tasks = tracker.tracked;
  if (tasks === undefined || tasks.length === 0) return out;
  return out instanceof Promise
    ? out.then((resolved) => drainTrackedWaitUntils(resolved, tasks, platformCtx, waitUntilTimeout))
    : drainTrackedWaitUntils(out, tasks, platformCtx, waitUntilTimeout);
}

export function createServerlessAdapter<Event, Result, Ctx = unknown>(
  options: ServerlessAdapterOptions<Event, Result, Ctx>
): { createHandler(appSource: AppSource<Application>): ServerlessHandler<Event, Result, Ctx> } {
  const { mappers, provider, timeout, waitUntilTimeout, platform } = options;
  return {
    createHandler(appSource: AppSource<Application>): ServerlessHandler<Event, Result, Ctx> {
      const engine = createEdgeFetchHandler(appSource, {
        ...(timeout !== undefined ? { timeout } : {}),
        ...(platform !== undefined ? { platform } : {}),
        cloudflare: false,
        requirePlatformPeerIp: true,
      });
      const fixedMapper =
        provider !== undefined ? mappers.find((m) => m.name === provider) : undefined;

      return (event: Event, platformCtx?: Ctx): Promise<Result> => {
        if (platformCtx && typeof platformCtx === 'object' && 'callbackWaitsForEmptyEventLoop' in platformCtx) {
          (platformCtx as { callbackWaitsForEmptyEventLoop: boolean }).callbackWaitsForEmptyEventLoop = false;
        }

        let mapper: EventMapper<Event, Result, Ctx>;
        let request: Request;
        let platformPeerIp: string;
        try {
          mapper = fixedMapper ?? resolveMapper(mappers, provider, event);
          request = mapper.toRequest(event, platformCtx);
          platformPeerIp = mapper.platformSourceIp?.(event) ?? '';
        } catch (err: unknown) {
          return Promise.reject(toError(err));
        }

        const tracker = new ServerlessWaitTracker();
        const res = engine(request, tracker, platformPeerIp);
        if (res instanceof Promise) {
          return res.then((response) =>
            finishServerlessResult(response, mapper, event, tracker, platformCtx, waitUntilTimeout)
          );
        }
        const out = finishServerlessResult(
          res,
          mapper,
          event,
          tracker,
          platformCtx,
          waitUntilTimeout
        );
        return out instanceof Promise ? out : Promise.resolve(out);
      };
    },
  };
}
