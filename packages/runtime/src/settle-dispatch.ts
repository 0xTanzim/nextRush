import { HttpError } from '@nextrush/errors';
import { isThenable, RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { RequestAbortedError } from './body-transport';
import {
  DEADLINE_CAPACITY_EXCEEDED_MESSAGE,
  DeadlineScheduler,
} from './deadline-scheduler';

export const SETTLE_TURNS = 12;

/** @internal */
export const FLUSH_WITH_STATE = Symbol();

/** @internal */
export interface DoneFlag {
  readonly done: boolean;
}

export function settleTurnsFor(hasBody: boolean): number {
  return hasBody ? 0 : SETTLE_TURNS;
}

export interface SettleContext {
  readonly responded: boolean;
  readonly status: number;
  triggerTimeout?(reason?: unknown): void;
  readonly bodyLength?: number;
}

export interface DispatchSink<TCtx extends SettleContext, TOut = void> {
  flush(ctx: TCtx, value?: unknown, isDone?: () => boolean): TOut | Promise<TOut>;
  onError(error: unknown, ctx: TCtx): TOut | Promise<TOut>;
  onTimeout(ctx: TCtx): TOut | Promise<TOut>;
  onCapacityExceeded?(ctx: TCtx): TOut;
  onFatalError?(fatal: unknown, originalError: unknown, ctx: TCtx): TOut;
  onSourceError?(error: unknown, ctx: TCtx): unknown;
  extendTimeout?(ctx: TCtx): number;
  /** @internal */
  [FLUSH_WITH_STATE]?: (ctx: TCtx, value: unknown, state: DoneFlag) => TOut | Promise<TOut>;
}

export interface DispatchSettleHooks<TCtx extends SettleContext, TOut = void> {
  scheduler?: DeadlineScheduler;
  timeoutMs?: number;
  settleTurns?: number;
  signal?: AbortSignal;
  onAbort?: (ctx: TCtx, reason: unknown) => TOut | Promise<TOut>;
  onFinally?: (ctx: TCtx, result: TOut | undefined, error?: unknown) => void;
  allowSync?: boolean;
  deferTriggerTimeout?: boolean;
  rejectOnTimeoutError?: boolean;
  claimSettle?: (ctx: TCtx) => boolean;
}

let sharedDefaultScheduler: DeadlineScheduler | undefined;

interface SettleState<TCtx extends SettleContext, TOut> {
  done: boolean;
  err: boolean;
  id: number;
  rem: number;
  readonly promise: Promise<TOut>;
  readonly ctx: TCtx;
  readonly sink: DispatchSink<TCtx, TOut>;
  readonly hooks: DispatchSettleHooks<TCtx, TOut> | undefined;
  readonly sched: DeadlineScheduler | undefined;
  readonly res: (value: TOut | PromiseLike<TOut>) => void;
  readonly rej: (reason?: unknown) => void;
  offAbort: (() => void) | undefined;
}

function makeState<TCtx extends SettleContext, TOut>(
  ctx: TCtx,
  sink: DispatchSink<TCtx, TOut>,
  hooks?: DispatchSettleHooks<TCtx, TOut>,
  sched?: DeadlineScheduler
): SettleState<TCtx, TOut> {
  let res!: (value: TOut | PromiseLike<TOut>) => void;
  let rej!: (reason?: unknown) => void;
  const promise = new Promise<TOut>((resolve, reject) => {
    res = resolve;
    rej = reject;
  });
  return {
    done: false,
    err: false,
    id: 0,
    rem: 0,
    promise,
    ctx,
    sink,
    hooks,
    sched,
    res,
    rej,
    offAbort: undefined,
  };
}

function clearDeferred<TCtx extends SettleContext, TOut>(s: SettleState<TCtx, TOut>): void {
  if (s.rem > 0) {
    s.rem = 0;
    s.sched?._def(-1);
  }
}

function cleanup<TCtx extends SettleContext, TOut>(s: SettleState<TCtx, TOut>): void {
  if (s.id !== 0 && s.sched !== undefined) {
    s.sched.cancelId(s.id);
    s.id = 0;
  }
  clearDeferred(s);
  if (s.offAbort !== undefined) {
    const fn = s.offAbort;
    s.offAbort = undefined;
    fn();
  }
}

function finish<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  out: TOut,
  error?: unknown,
  claimed = false
): void {
  const h = s.hooks;
  if (!claimed) {
    if (s.done) return;
    if (h?.claimSettle !== undefined && !h.claimSettle(s.ctx)) {
      s.done = true;
      cleanup(s);
      return;
    }
    s.done = true;
  }
  cleanup(s);
  h?.onFinally?.(s.ctx, out, error);
  s.res(out);
}

function failFatal<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  fatal: unknown,
  orig: unknown,
  claimed: boolean
): void {
  if (!claimed && s.done) return;
  if (s.sink.onFatalError !== undefined) {
    try {
      finish(s, s.sink.onFatalError(fatal, orig, s.ctx), orig !== undefined ? orig : fatal, claimed);
      return;
    } catch (nested: unknown) {
      fatal = nested;
    }
  }
  if (!claimed) s.done = true;
  cleanup(s);
  s.hooks?.onFinally?.(s.ctx, undefined, fatal);
  s.rej(fatal);
}

function settleOut<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  out: TOut | Promise<TOut>,
  err: unknown,
  claimed: boolean,
  fatalOnReject: boolean
): void {
  if (isThenable(out)) {
    Promise.resolve(out).then(
      (v) => {
        finish(s, v, err, claimed);
      },
      (e: unknown) => {
        if (fatalOnReject) failFatal(s, e, err, claimed);
        else runErr(s, e, claimed);
      }
    );
  } else {
    finish(s, out, err, claimed);
  }
}

function runErr<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  error: unknown,
  claimed = false
): void {
  if (!claimed) {
    if (s.done || s.err) return;
    s.err = true;
  }
  try {
    settleOut(s, s.sink.onError(error, s.ctx), error, claimed, true);
  } catch (fatal: unknown) {
    failFatal(s, fatal, error, claimed);
  }
}

function runFlush<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  value?: unknown
): void {
  if (s.done) return;
  const fastFlush = s.sink[FLUSH_WITH_STATE];
  try {
    const out =
      fastFlush !== undefined
        ? fastFlush(s.ctx, value, s)
        : s.sink.flush(s.ctx, value, s.sink.flush.length >= 3 ? () => s.done : undefined);
    settleOut(s, out, undefined, false, false);
  } catch (err: unknown) {
    runErr(s, err);
  }
}

function onDeadline<TCtx extends SettleContext, TOut>(s: SettleState<TCtx, TOut>): void {
  if (s.done) return;
  if (s.sink.extendTimeout !== undefined && s.sched !== undefined) {
    const extraMs = s.sink.extendTimeout(s.ctx);
    if (extraMs > 0) {
      const nextId = s.sched.tryRegisterArg(extraMs, onDeadline, s);
      if (nextId > 0) {
        s.id = nextId;
        return;
      }
    }
  }
  s.done = true;
  cleanup(s);
  const h = s.hooks;
  try {
    if (h?.deferTriggerTimeout !== true) s.ctx.triggerTimeout?.();
    settleOut(s, s.sink.onTimeout(s.ctx), undefined, true, false);
  } catch (err: unknown) {
    if (h?.rejectOnTimeoutError === true) {
      h.onFinally?.(s.ctx, undefined, err);
      s.rej(err);
      return;
    }
    runErr(s, err, true);
  }
}

function resolveScheduler<TCtx extends SettleContext, TOut>(
  timeoutMs: number,
  hooks?: DispatchSettleHooks<TCtx, TOut>
): DeadlineScheduler | undefined {
  return timeoutMs > 0
    ? (hooks?.scheduler ?? (sharedDefaultScheduler ??= new DeadlineScheduler()))
    : hooks?.scheduler;
}

function registerDeadlineNow<TCtx extends SettleContext, TOut>(
  state: SettleState<TCtx, TOut>,
  sched: DeadlineScheduler,
  timeoutMs: number
): void {
  if (state.done) return;
  const id = sched.tryRegisterArg(timeoutMs, onDeadline, state);
  if (id !== -1) {
    state.id = id;
    return;
  }
  if (state.sink.onCapacityExceeded !== undefined) {
    finish(state, state.sink.onCapacityExceeded(state.ctx));
  } else {
    const capErr = new HttpError(503, DEADLINE_CAPACITY_EXCEEDED_MESSAGE, { expose: true });
    if (state.err) failFatal(state, capErr, undefined, false);
    else runErr(state, capErr);
  }
}

let deferQueue: SettleState<SettleContext, unknown>[] = [];
let deferScheduled = false;

function scheduleDeferred(): void {
  if (!deferScheduled) {
    deferScheduled = true;
    queueMicrotask(drainDeferred);
  }
}

function drainDeferred(): void {
  deferScheduled = false;
  const batch = deferQueue;
  deferQueue = [];
  let firstErr: unknown;
  let hasErr = false;
  try {
    for (const state of batch) {
      if (state.done) continue;
      if (state.rem > 1) {
        state.rem--;
        deferQueue.push(state);
      } else {
        try {
          registerDeadlineNow(state, state.sched!, state.hooks?.timeoutMs ?? 0);
        } catch (err: unknown) {
          if (!hasErr) {
            firstErr = err;
            hasErr = true;
          }
        } finally {
          clearDeferred(state);
        }
      }
    }
  } finally {
    if (deferQueue.length > 0) scheduleDeferred();
  }
  if (hasErr) throw firstErr;
}

function armDeadline<TCtx extends SettleContext, TOut>(
  state: SettleState<TCtx, TOut>,
  timeoutMs: number,
  turns: number
): void {
  const sched = state.sched;
  if (timeoutMs <= 0 || sched === undefined) return;
  if (turns <= 0) {
    registerDeadlineNow(state, sched, timeoutMs);
    return;
  }
  state.rem = turns;
  sched._def(1);
  deferQueue.push(state as unknown as SettleState<SettleContext, unknown>);
  scheduleDeferred();
}

export function settleDispatch<TCtx extends SettleContext, TOut = void>(
  ctx: TCtx,
  dispatch: unknown,
  sink: DispatchSink<TCtx, TOut>,
  hooks?: DispatchSettleHooks<TCtx, TOut>
): TOut | Promise<TOut> {
  const timeoutMs = hooks?.timeoutMs ?? 0;
  let raw: unknown;
  if (typeof dispatch === 'function') {
    try {
      raw = (dispatch as () => unknown)();
    } catch (err: unknown) {
      const s = makeState(ctx, sink, hooks, resolveScheduler(timeoutMs, hooks));
      runErr(s, err);
      if (!s.done) armDeadline(s, timeoutMs, 0);
      return s.promise;
    }
  } else {
    raw = dispatch;
  }

  if (raw === undefined || raw === RESOLVED_PROMISE || !isThenable(raw)) {
    if (hooks?.allowSync === true) {
      if (hooks.claimSettle?.(ctx) === false) return undefined as TOut;
      try {
        const out = sink.flush(ctx);
        if (!isThenable(out)) {
          hooks.onFinally?.(ctx, out);
          return out;
        }
        const s = makeState(ctx, sink, hooks);
        settleOut(s, out, undefined, true, false);
        return s.promise;
      } catch (err: unknown) {
        const s = makeState(ctx, sink, hooks);
        runErr(s, err, true);
        return s.promise;
      }
    }
    const s = makeState(ctx, sink, hooks);
    runFlush(s);
    return s.promise;
  }

  const sched = resolveScheduler(timeoutMs, hooks);
  const state = makeState(ctx, sink, hooks, sched);

  const signal = hooks?.signal;
  if (signal !== undefined) {
    const onAbort = (): void => {
      if (state.done) return;
      state.done = true;
      cleanup(state);
      const reason: unknown = signal.reason ?? new RequestAbortedError();
      if (hooks?.onAbort !== undefined) {
        try {
          settleOut(state, hooks.onAbort(ctx, reason), reason, true, true);
        } catch (fatal: unknown) {
          failFatal(state, fatal, reason, true);
        }
        return;
      }
      runErr(state, reason, true);
    };
    if (signal.aborted) {
      onAbort();
      return state.promise;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    state.offAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
    };
  }

  const source = raw instanceof Promise ? raw : Promise.resolve(raw);
  source.then(
    (v) => {
      runFlush(state, v);
    },
    (e: unknown) => {
      if (sink.onSourceError !== undefined) {
        try {
          e = sink.onSourceError(e, ctx);
        } catch (m: unknown) {
          e = m;
        }
      }
      runErr(state, e);
    }
  );

  armDeadline(state, timeoutMs, hooks?.settleTurns ?? 0);

  return state.promise;
}
