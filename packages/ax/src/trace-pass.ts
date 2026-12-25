import { MIDDLEWARE_META, MIDDLEWARE_NAME_KEY, StageKind, type CompiledAppIR, type CompiledRouteIR, type Context, type GlobalStackStages, type IrPass, type IrPassContext, type Middleware, type MiddlewareMeta, type SourceOrigin, type StageIR } from '@nextrush/types';
import type { TraceHop } from './types';
import { classifyStageEffects, recordWrappedStageOrigins } from '@nextrush/shared/executor';
import { settleHandlerReturn } from '@nextrush/shared/settle';
import { SNAPSHOT_RESPONSE_HEADERS_KEY } from '@nextrush/types/symbols';
import { monotonicNowMs as nowMs } from '@nextrush/shared/time';

export interface TraceHopSink {
  onStageStart?(index: number): void;
  onStageEnd(hop: TraceHop): void;
}

function snapshotResponseHeaders(ctx: Context): Record<string, string> {
  const snapFn = (ctx as unknown as Partial<Record<symbol, () => Record<string, string>>>)[
    SNAPSHOT_RESPONSE_HEADERS_KEY
  ];
  if (typeof snapFn === 'function') {
    return snapFn.call(ctx);
  }
  const out = Object.create(null) as Record<string, string>;
  const rawRes = (
    ctx as unknown as { res?: { getHeaders?: () => Record<string, unknown> | null | undefined } | null }
  ).res;
  if (rawRes !== undefined && rawRes !== null && typeof rawRes.getHeaders === 'function') {
    const hdrs = rawRes.getHeaders();
    if (hdrs !== undefined && hdrs !== null && typeof hdrs === 'object') {
      for (const [k, v] of Object.entries(hdrs)) {
        if (v !== undefined) {
          out[k.toLowerCase()] = Array.isArray(v)
            ? v.map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).join(', ')
            : typeof v === 'string' || typeof v === 'number'
              ? String(v)
              : '';
        }
      }
    }
    return out;
  }
  const cold = (ctx as unknown as { _cold?: unknown[] })._cold;
  if (Array.isArray(cold)) {
    const rec = cold[5] as
      | {
          extraHeaders?: () => readonly (readonly [string, string | readonly string[]])[];
          contentType?: string | null;
        }
      | null
      | undefined;
    if (rec !== undefined && rec !== null && typeof rec.extraHeaders === 'function') {
      if (typeof rec.contentType === 'string' && rec.contentType.length > 0) {
        out['content-type'] = rec.contentType;
      }
      for (const [k, v] of rec.extraHeaders()) {
        out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      return out;
    }
    const fastHeaders = cold[13];
    if (fastHeaders instanceof Headers) {
      fastHeaders.forEach((v, k) => {
        out[k.toLowerCase()] = v;
      });
      return out;
    }
  }
  const webHeaders = (ctx as unknown as { _responseHeaders?: Headers })._responseHeaders;
  if (webHeaders instanceof Headers) {
    webHeaders.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  }
  return out;
}

function diffResponseHeaders(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
): { headersAdded: Record<string, string>; headersModified: Record<string, string> } {
  const headersAdded = Object.create(null) as Record<string, string>;
  const headersModified = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(after)) {
    const prev = Object.hasOwn(before, k) ? before[k] : undefined;
    if (prev === undefined) {
      headersAdded[k] = v;
    } else if (prev !== v) {
      headersModified[k] = v;
    }
  }
  return { headersAdded, headersModified };
}

function resolveStageLabel(
  stage: StageIR,
  route?: CompiledRouteIR
): {
  readonly name: string;
  readonly category: string;
  readonly state: 'declared' | 'unknown';
  readonly origin?: SourceOrigin;
} {
  if (stage.kind === StageKind.HANDLER) {
    if (route?.mountPrefix !== undefined && route.mountPrefix !== '/') {
      return {
        name: `router:${route.mountPrefix}`,
        category: 'routing',
        state: 'declared',
        ...(route.origin !== undefined ? { origin: route.origin } : {}),
      };
    }
    return {
      name: stage.name || 'handler',
      category: 'handler',
      state: 'declared',
      ...(route?.origin !== undefined ? { origin: route.origin } : {}),
    };
  }
  const fnCarrier = stage.fn as unknown as Partial<Record<symbol, unknown>>;
  const meta = fnCarrier[MIDDLEWARE_META] as MiddlewareMeta | undefined;
  if (meta?.name) {
    return {
      name: meta.name,
      category: meta.category ?? stage.category ?? 'custom',
      state: 'declared',
      ...(meta.origin !== undefined ? { origin: meta.origin } : {}),
    };
  }
  const named = fnCarrier[MIDDLEWARE_NAME_KEY];
  if (typeof named === 'string' && named.length > 0) {
    return {
      name: named,
      category: stage.category ?? 'custom',
      state: 'declared',
    };
  }
  if (stage.name && !stage.name.startsWith('middleware#') && stage.name !== 'mw') {
    return {
      name: stage.name,
      category: stage.category ?? 'custom',
      state: 'declared',
    };
  }
  return {
    name: 'custom/unknown',
    category: stage.category ?? 'custom',
    state: 'unknown',
  };
}

export function createAxTracePass(sink: TraceHopSink): IrPass {
  const wrappedCache = new WeakMap<StageIR, StageIR>();
  let stageCounter = 0;

  const wrapStage = (stage: StageIR, route?: CompiledRouteIR): StageIR => {
    const cached = wrappedCache.get(stage);
    if (cached !== undefined) return cached;

    const label = resolveStageLabel(stage, route);
    const inner = stage.fn;

    const tracedFn: Middleware = (ctx: Context, next?: () => Promise<void>): Promise<void> => {
      const index = stageCounter++;
      sink.onStageStart?.(index);
      const start = nowMs();
      const enteredPath = ctx.path;
      const statusBefore = ctx.status;
      const respondedBefore = ctx.responded;
      const headersBefore = snapshotResponseHeaders(ctx);
      let calledNext = false;
      let nextSettled = false;

      const wrappedNext: (() => Promise<void>) | undefined = next
        ? () => {
            calledNext = true;
            return next().then(
              () => {
                nextSettled = true;
              },
              (err: unknown) => {
                nextSettled = true;
                throw err;
              }
            );
          }
        : undefined;

      const finish = (err?: unknown): void => {
        const respondedAfter = ctx.responded;
        const { headersAdded, headersModified } = diffResponseHeaders(
          headersBefore,
          snapshotResponseHeaders(ctx)
        );
        const hop: TraceHop = {
          index,
          name: label.name,
          stage: label.category,
          state: label.state,
          enteredPath,
          ...(ctx.path !== enteredPath ? { rewrittenPath: ctx.path } : {}),
          durationMs: Math.max(0, nowMs() - start),
          calledNext,
          responded: !respondedBefore && respondedAfter,
          threw: err !== undefined,
          statusBefore,
          statusAfter: ctx.status,
          headersAdded,
          headersModified,
          ...(label.origin !== undefined ? { origin: label.origin } : {}),
          ...(calledNext && !nextSettled ? { unawaitedNext: true } : {}),
        };
        sink.onStageEnd(hop);
      };

      const isHandlerStage = stage.kind === StageKind.HANDLER;
      try {
        const out = (inner as (c: Context, n?: () => Promise<void>) => unknown)(ctx, wrappedNext);
        if (out && typeof (out as PromiseLike<unknown>).then === 'function') {
          return Promise.resolve<unknown>(out).then(
            async (val: unknown) => {
              if (isHandlerStage && val !== undefined && !ctx.responded) {
                await settleHandlerReturn(ctx, val);
              }
              finish();
            },
            (err: unknown) => {
              finish(err);
              throw err;
            }
          );
        }
        if (isHandlerStage && out !== undefined && !ctx.responded) {
          const settled = settleHandlerReturn(ctx, out);
          if (settled && typeof (settled as PromiseLike<unknown>).then === 'function') {
            return Promise.resolve(settled).then(
              () => {
                finish();
              },
              (err: unknown) => {
                finish(err);
                throw err;
              }
            );
          }
        }
        finish();
        return out as Promise<void>;
      } catch (err: unknown) {
        finish(err);
        throw err;
      }
    };

    const resolvedEffects = stage.effects ?? classifyStageEffects(inner);
    recordWrappedStageOrigins(tracedFn, [inner], resolvedEffects);
    const out: StageIR =
      stage.effects === undefined && resolvedEffects !== 0
        ? { ...stage, fn: tracedFn, effects: resolvedEffects }
        : { ...stage, fn: tracedFn };
    wrappedCache.set(stage, out);
    return out;
  };

  return {
    name: 'ax-trace',
    order: 200,
    apply(ir: CompiledAppIR, context: IrPassContext) {
      const wrapList = (list: readonly StageIR[], route?: CompiledRouteIR): StageIR[] =>
        list.map((s) => wrapStage(s, route));
      const routes = ir.routes.map((route) => {
        const stages = wrapList(route.stages, route);
        const handlerStage = stages.find((s) => s.kind === StageKind.HANDLER);
        return {
          ...route,
          stages,
          ...(handlerStage !== undefined ? { handler: handlerStage.fn } : {}),
        };
      });
      const fallbackStages = wrapList(ir.fallbackStages);
      const ss = context.stackStages;
      const stackStages: GlobalStackStages = {
        guardPreStages: ss.guardPreStages.map((list) => wrapList(list)),
        rootPreStages: wrapList(ss.rootPreStages),
        postStages: wrapList(ss.postStages),
        fallbackStages,
      };
      return {
        ir: { ...ir, routes, fallbackStages },
        stackStages,
      };
    },
  };
}
