import { toError } from '@nextrush/errors';
import {
  DISPATCH_SETTLED_SYNC,
  MIDDLEWARE_META,
  RESOLVED_PROMISE as RESOLVED,
  type Context,
  type DispatchMarkerCarrier,
  type KnowledgeState,
  type Middleware,
  type Next,
  type SourceOrigin,
  type TraceHop,
} from '@nextrush/types';
import { createEmptyMiddlewareRunner, emitDoubleResponseWarning, rejectMultipleNext } from '@nextrush/types/executor';
import type { ComposedMiddleware } from '@nextrush/types/executor';

export interface MiddlewareMeta {
  readonly name: string;
  readonly category?: string;
  readonly scope?: string;
  readonly origin?: SourceOrigin;
}

export interface PipelineTraceObserver {
  readonly hangTimeoutMs?: number;
  onStageStart?(index: number, fn: Middleware, ctx: Context): void;
  onStageEnd?(hop: TraceHop): void;
  onUnawaitedNext?(hop: TraceHop): void;
  onDoubleResponse?(index: number, fn: Middleware, ctx: Context): void;
  onHangWarning?(index: number, fn: Middleware, ctx: Context, elapsedMs: number): void;
}

interface TracedPlan {
  readonly stack: readonly Middleware[];
  readonly len: number;
  readonly warnDoubleResponse: boolean;
  readonly terminalLast: boolean;
  readonly observer: PipelineTraceObserver;
}

interface TracedState {
  readonly plan: TracedPlan;
  readonly ctx: Context;
  readonly outer: Next | undefined;
  index: number;
}

function readMiddlewareMeta(fn: Middleware): {
  name: string;
  stage: string;
  state: KnowledgeState;
  origin?: SourceOrigin;
} {
  const meta = (fn as unknown as Partial<Record<typeof MIDDLEWARE_META, MiddlewareMeta>>)[
    MIDDLEWARE_META
  ];
  if (meta !== undefined && typeof meta.name === 'string' && meta.name.length > 0) {
    return {
      name: meta.name,
      stage: meta.category ?? meta.scope ?? 'middleware',
      state: 'declared',
      ...(meta.origin !== undefined ? { origin: meta.origin } : {}),
    };
  }
  return {
    name: 'custom/unknown',
    stage: 'custom',
    state: 'unknown',
  };
}

function snapshotHeaders(ctx: Context): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = (ctx as unknown as { res?: { getHeaders?: () => Record<string, unknown> } }).res;
  if (raw !== undefined && typeof raw.getHeaders === 'function') {
    for (const [k, v] of Object.entries(raw.getHeaders())) {
      if (v !== undefined) {
        out[k.toLowerCase()] = Array.isArray(v)
          ? v.map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).join(', ')
          : typeof v === 'string' || typeof v === 'number'
            ? String(v)
            : '';
      }
    }
    return out;
  }
  const webHeaders = (ctx as unknown as { _responseHeaders?: Headers })._responseHeaders;
  if (webHeaders instanceof Headers) {
    webHeaders.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  }
  return out;
}

function diffHeaders(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
): {
  headersAdded: Record<string, string>;
  headersModified: Record<string, string>;
} {
  const headersAdded: Record<string, string> = {};
  const headersModified: Record<string, string> = {};
  for (const [k, v] of Object.entries(after)) {
    if (!(k in before)) {
      headersAdded[k] = v;
    } else if (before[k] !== v) {
      headersModified[k] = v;
    }
  }
  return { headersAdded, headersModified };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function composeTracedPipeline(
  middleware: Middleware[],
  warnDoubleResponse: boolean,
  terminalLast: boolean,
  observer: PipelineTraceObserver
): ComposedMiddleware {
  if (!Array.isArray(middleware)) {
    // ax-allow: web-spec
    throw new TypeError('Middleware stack must be an array');
  }
  for (const fn of middleware) {
    if (typeof fn !== 'function') {
      // ax-allow: web-spec
      throw new TypeError('Middleware must be a function');
    }
  }
  const stack = [...middleware];
  if (stack.length === 0) {
    return createEmptyMiddlewareRunner();
  }
  return createTracedPipelineRunner(stack, warnDoubleResponse, terminalLast, observer);
}

function createTracedPipelineRunner(
  stack: readonly Middleware[],
  warnDoubleResponse: boolean,
  terminalLast: boolean,
  observer: PipelineTraceObserver
): (ctx: Context, next?: Next) => Promise<void> {
  const plan: TracedPlan = {
    stack,
    len: stack.length,
    warnDoubleResponse,
    terminalLast,
    observer,
  };
  return function tracedComposedMiddleware(ctx: Context, next?: Next): Promise<void> {
    return dispatchTracedStep({ plan, ctx, outer: next, index: 0 }, 0);
  };
}

interface StageTrack {
  calledNext: boolean;
  nextSettled: boolean;
  doubleResponse: boolean;
  hung: boolean;
}

function dispatchTracedStep(state: TracedState, i: number): Promise<void> {
  state.index = i;
  const { ctx, plan } = state;
  const { len, observer } = plan;

  const fn = i < len ? plan.stack[i] : i === len ? state.outer : undefined;
  if (fn === undefined) {
    if (state.outer === undefined) {
      (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
    }
    return RESOLVED;
  }

  const stage: Middleware = fn;
  const isTerminal = plan.terminalLast && i === len - 1 && state.outer === undefined;
  const meta = readMiddlewareMeta(stage);
  const enteredPath = ctx.path;
  const statusBefore = ctx.status;
  const respondedBefore = ctx.responded;
  const headersBefore = snapshotHeaders(ctx);
  const startMs = nowMs();
  const track: StageTrack = {
    calledNext: false,
    nextSettled: false,
    doubleResponse: false,
    hung: false,
  };
  let nextPromise: Promise<void> | undefined;

  observer.onStageStart?.(i, stage, ctx);

  let hangTimer: ReturnType<typeof setTimeout> | undefined;
  if (observer.hangTimeoutMs !== undefined && observer.hangTimeoutMs > 0) {
    hangTimer = setTimeout(() => {
      track.hung = true;
      observer.onHangWarning?.(i, stage, ctx, nowMs() - startMs);
    }, observer.hangTimeoutMs);
    if (typeof hangTimer === 'object' && 'unref' in hangTimer) {
      (hangTimer as { unref(): void }).unref();
    }
  }

  const wrappedNext: Next = (): Promise<void> => {
    if (state.index > i) return rejectMultipleNext();
    track.calledNext = true;
    if (ctx.responded) {
      track.doubleResponse = true;
      observer.onDoubleResponse?.(i, stage, ctx);
      if (plan.warnDoubleResponse) emitDoubleResponseWarning(i);
    }
    const downstream = dispatchTracedStep(state, i + 1);
    nextPromise = Promise.resolve(downstream).then(
      () => {
        track.nextSettled = true;
      },
      (err: unknown) => {
        track.nextSettled = true;
        throw err;
      }
    );
    return nextPromise;
  };

  const finalize = (threw: boolean, tailCallMatched: boolean): void => {
    if (hangTimer !== undefined) {
      clearTimeout(hangTimer);
      hangTimer = undefined;
    }
    const headersAfter = snapshotHeaders(ctx);
    const { headersAdded, headersModified } = diffHeaders(headersBefore, headersAfter);
    const headersChanged =
      Object.keys(headersAdded).length > 0 || Object.keys(headersModified).length > 0;
    const unawaitedNext = track.calledNext && !track.nextSettled && !tailCallMatched;
    if (respondedBefore && (statusBefore !== ctx.status || headersChanged)) {
      if (!track.doubleResponse) {
        track.doubleResponse = true;
        observer.onDoubleResponse?.(i, stage, ctx);
      }
    }
    const hop: TraceHop = {
      index: i,
      name: meta.name,
      stage: meta.stage,
      state: meta.state,
      ...(meta.origin !== undefined ? { origin: meta.origin } : {}),
      enteredPath,
      ...(ctx.path !== enteredPath ? { rewrittenPath: ctx.path } : {}),
      calledNext: track.calledNext,
      responded: ctx.responded,
      threw,
      ...(unawaitedNext ? { unawaitedNext: true } : {}),
      ...(track.doubleResponse ? { doubleResponse: true } : {}),
      ...(track.hung ? { hung: true } : {}),
      statusBefore,
      statusAfter: ctx.status,
      headersAdded,
      headersModified,
      durationMs: nowMs() - startMs,
    };
    if (unawaitedNext) {
      observer.onUnawaitedNext?.(hop);
    }
    observer.onStageEnd?.(hop);
  };

  try {
    const rawResult = isTerminal
      ? (stage as unknown as (ctx: Context) => unknown)(ctx)
      : stage(ctx, wrappedNext);

    if (rawResult === RESOLVED || rawResult === undefined) {
      if (i === 0 && !track.calledNext) {
        (ctx as Context & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] = true;
      }
      finalize(false, false);
      return RESOLVED;
    }

    const tailCallMatched = nextPromise !== undefined && rawResult === nextPromise;
    return Promise.resolve(rawResult as PromiseLike<void>).then(
      () => {
        finalize(false, tailCallMatched);
      },
      (err: unknown) => {
        finalize(true, tailCallMatched);
        throw err;
      }
    );
  } catch (err: unknown) {
    finalize(true, false);
    return Promise.reject(toError(err));
  }
}
