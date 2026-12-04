/**
 * @nextrush/adapter-serverless - Adapter
 *
 * `createServerlessAdapter({ mappers, provider?, timeout? })` returns a handler
 * factory. The execution model (per-invocation, stateless, timeout→504, warm
 * `ready()` reuse) is delegated to the edge adapter's fetch engine; this module
 * owns only mapper resolution and the event↔Request/Response translation.
 *
 * @packageDocumentation
 */

import type { Application } from '@nextrush/core';
import { createFetchHandler as createEdgeFetchHandler, type EdgeExecutionContext } from '@nextrush/adapter-edge';
import type { AppSource, EventMapper, ServerlessAdapterOptions, ServerlessHandler } from './types';

/**
 * Resolve the mapper for an invocation.
 *
 * @remarks
 * Explicit-first: a configured `provider` wins and is resolved once. Otherwise
 * `detect(event)` runs per invocation and the first match is used. Throws a
 * clear configuration error when neither yields a mapper.
 */
function resolveMapper<Event, Result, Ctx>(
  mappers: readonly EventMapper<Event, Result, Ctx>[],
  provider: string | undefined,
  event: Event
): EventMapper<Event, Result, Ctx> {
  if (provider !== undefined) {
    const explicit = mappers.find((m) => m.name === provider);
    if (explicit === undefined) {
      throw new Error(
        `[nextrush/serverless] No EventMapper named "${provider}" in the adapter's mappers. Registered: ${mappers.map((m) => m.name).join(', ') || '(none)'}.`
      );
    }
    return explicit;
  }
  const detected = mappers.find((m) => m.detect?.(event) === true);
  if (detected === undefined) {
    throw new Error(
      `[nextrush/serverless] No EventMapper matched the event via detect(). Set an explicit "provider" or add a mapper with a detect() that recognizes it. Registered: ${mappers.map((m) => m.name).join(', ') || '(none)'}.`
    );
  }
  return detected;
}

/**
 * Create a serverless adapter over an immutable, adapter-scoped mapper registry.
 *
 * @advanced **Runtime authors only (Tier 3).** Application developers should use a
 * Tier-1 handler — {@link createLambdaHandler}, `createGoogleHandler`,
 * `createAzureHandler` — which wires the right mapper(s) for you. Reach for this
 * only to support a platform NextRush doesn't ship (Oracle, Fly.io, OpenFaaS).
 *
 * @param options - The mappers, optional explicit provider, and per-invocation timeout.
 * @returns A `{ createHandler(app) }` factory producing an event→result handler.
 *
 * @example
 * ```typescript
 * import { createServerlessAdapter, type EventMapper } from '@nextrush/adapter-serverless';
 *
 * const adapter = createServerlessAdapter({ mappers: [myOracleMapper] });
 * export const handler = adapter.createHandler(app);
 * ```
 */
export function createServerlessAdapter<Event, Result, Ctx = unknown>(
  options: ServerlessAdapterOptions<Event, Result, Ctx>
): { createHandler(appSource: AppSource<Application>): ServerlessHandler<Event, Result, Ctx> } {
  const { mappers, provider, timeout, platform } = options;
  return {
    createHandler(appSource: AppSource<Application>): ServerlessHandler<Event, Result, Ctx> {
      const engine = createEdgeFetchHandler(appSource, {
        ...(timeout !== undefined ? { timeout } : {}),
        ...(platform !== undefined ? { platform } : {}),
      });
      const fixedMapper =
        provider !== undefined ? mappers.find((m) => m.name === provider) : undefined;

      return (event: Event, platformCtx?: Ctx): Promise<Result> => {
        if (platformCtx && typeof platformCtx === 'object' && 'callbackWaitsForEmptyEventLoop' in platformCtx) {
          (platformCtx as { callbackWaitsForEmptyEventLoop: boolean }).callbackWaitsForEmptyEventLoop = false;
        }

        let mapper: EventMapper<Event, Result, Ctx>;
        let request: Request;
        try {
          mapper = fixedMapper ?? resolveMapper(mappers, provider, event);
          request = mapper.toRequest(event, platformCtx);
        } catch (err: unknown) {
          return Promise.reject(err instanceof Error ? err : new Error(String(err), { cause: err }));
        }

        let trackedTasks: Promise<unknown>[] | undefined;
        const executionContext: EdgeExecutionContext = {
          waitUntil(promise: Promise<unknown>): void {
            promise.catch((): undefined => undefined);
            (trackedTasks ??= []).push(promise);
          },
        };

        const drainTasks = async (result: Result): Promise<Result> => {
          const lambdaRemainingMs =
            typeof (platformCtx as { getRemainingTimeInMillis?: () => number } | null | undefined)?.getRemainingTimeInMillis ===
            'function'
              ? (platformCtx as { getRemainingTimeInMillis: () => number }).getRemainingTimeInMillis() - 500
              : undefined;

          const maxWaitMs =
            lambdaRemainingMs !== undefined
              ? Math.max(0, Math.min(lambdaRemainingMs, 5000))
              : 5000;

          if (maxWaitMs > 0 && trackedTasks !== undefined && trackedTasks.length > 0) {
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
        };

        const finishResponse = (response: Response): Result | Promise<Result> => {
          const out = mapper.fromResponse(response, event);
          if (trackedTasks === undefined || trackedTasks.length === 0) return out;
          return out instanceof Promise ? out.then(drainTasks) : drainTasks(out);
        };

        const res = engine(request, executionContext);
        if (res instanceof Promise) {
          return res.then(finishResponse);
        }
        const out = finishResponse(res);
        return out instanceof Promise ? out : Promise.resolve(out);
      };
    },
  };
}
