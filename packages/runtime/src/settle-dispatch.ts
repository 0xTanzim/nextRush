import { HttpError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { RequestAbortedError } from './body-transport';
import {
  DEADLINE_CAPACITY_EXCEEDED_MESSAGE,
  DeadlineScheduler,
  deferMicrotasks,
} from './deadline-scheduler';

export const SETTLE_TURNS = 12;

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
  readonly ctx: TCtx;
  readonly sink: DispatchSink<TCtx, TOut>;
  readonly hooks: DispatchSettleHooks<TCtx, TOut> | undefined;
  readonly sched: DeadlineScheduler | undefined;
  readonly res: (value: TOut | PromiseLike<TOut>) => void;
  readonly rej: (reason?: unknown) => void;
  offAbort: (() => void) | undefined;
}

const NOOP = (): void => undefined;
let capRes: (v: unknown) => void = NOOP;
let capRej: (r?: unknown) => void = NOOP;

function capture(resolve: (v: unknown) => void, reject: (r?: unknown) => void): void {
  capRes = resolve;
  capRej = reject;
}

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    (typeof v === 'object' || typeof v === 'function') &&
    v !== null &&
    typeof (v as PromiseLike<unknown>).then === 'function'
  );
}

function cleanup<TCtx extends SettleContext, TOut>(s: SettleState<TCtx, TOut>): void {
  if (s.id !== 0 && s.sched !== undefined) {
    s.sched.cancelId(s.id);
    s.id = 0;
  }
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
  if (!claimed) {
    if (s.done) return;
    if (s.hooks?.claimSettle !== undefined && !s.hooks.claimSettle(s.ctx)) {
      s.done = true;
      cleanup(s);
      return;
    }
    s.done = true;
  }
  cleanup(s);
  s.hooks?.onFinally?.(s.ctx, out, error);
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
  onReject: (e: unknown) => void
): void {
  if (isThenable(out)) {
    Promise.resolve(out).then((v) => {
      finish(s, v, err, claimed);
    }, onReject);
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
    settleOut(s, s.sink.onError(error, s.ctx), error, claimed, (f) => {
      failFatal(s, f, error, claimed);
    });
  } catch (fatal: unknown) {
    failFatal(s, fatal, error, claimed);
  }
}

function runFlush<TCtx extends SettleContext, TOut>(
  s: SettleState<TCtx, TOut>,
  value?: unknown
): void {
  if (s.done) return;
  try {
    settleOut(s, s.sink.flush(s.ctx, value, () => s.done), undefined, false, (e) => {
      runErr(s, e);
    });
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
  try {
    if (s.hooks?.deferTriggerTimeout !== true) s.ctx.triggerTimeout?.();
    settleOut(s, s.sink.onTimeout(s.ctx), undefined, true, (e) => {
      runErr(s, e, true);
    });
  } catch (err: unknown) {
    if (s.hooks?.rejectOnTimeoutError === true) {
      s.hooks.onFinally?.(s.ctx, undefined, err);
      s.rej(err);
      return;
    }
    runErr(s, err, true);
  }
}

function makeState<TCtx extends SettleContext, TOut>(
  ctx: TCtx,
  sink: DispatchSink<TCtx, TOut>,
  hooks: DispatchSettleHooks<TCtx, TOut> | undefined,
  sched: DeadlineScheduler | undefined
): [Promise<TOut>, SettleState<TCtx, TOut>] {
  const promise = new Promise<unknown>(capture) as Promise<TOut>;
  const state: SettleState<TCtx, TOut> = {
    done: false,
    err: false,
    id: 0,
    ctx,
    sink,
    hooks,
    sched,
    res: capRes,
    rej: capRej,
    offAbort: undefined,
  };
  capRes = NOOP;
  capRej = NOOP;
  return [promise, state];
}

function resolveScheduler<TCtx extends SettleContext, TOut>(
  timeoutMs: number,
  hooks?: DispatchSettleHooks<TCtx, TOut>
): DeadlineScheduler | undefined {
  return timeoutMs > 0
    ? (hooks?.scheduler ?? (sharedDefaultScheduler ??= new DeadlineScheduler()))
    : hooks?.scheduler;
}

function armDeadline<TCtx extends SettleContext, TOut>(
  state: SettleState<TCtx, TOut>,
  timeoutMs: number,
  turns: number
): void {
  const sched = state.sched;
  if (timeoutMs <= 0 || sched === undefined) return;
  const arm = (): void => {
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
  };
  if (turns > 0) deferMicrotasks(turns, () => state.done, arm);
  else arm();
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
      const [p, s] = makeState(ctx, sink, hooks, resolveScheduler(timeoutMs, hooks));
      runErr(s, err);
      if (!s.done) armDeadline(s, timeoutMs, 0);
      return p;
    }
  } else {
    raw = dispatch;
  }

  if (raw === undefined || raw === RESOLVED_PROMISE || !isThenable(raw)) {
    if (hooks?.allowSync === true) {
      if (hooks.claimSettle !== undefined && !hooks.claimSettle(ctx)) return undefined as TOut;
      try {
        const out = sink.flush(ctx);
        if (!isThenable(out)) {
          hooks.onFinally?.(ctx, out);
          return out;
        }
        const [p, s] = makeState(ctx, sink, hooks, undefined);
        settleOut(s, out, undefined, true, (e) => {
          runErr(s, e, true);
        });
        return p;
      } catch (err: unknown) {
        const [p, s] = makeState(ctx, sink, hooks, undefined);
        runErr(s, err, true);
        return p;
      }
    }
    const [p, s] = makeState(ctx, sink, hooks, undefined);
    runFlush(s);
    return p;
  }

  const sched = resolveScheduler(timeoutMs, hooks);
  const [promise, state] = makeState(ctx, sink, hooks, sched);

  const signal = hooks?.signal;
  if (signal !== undefined) {
    const onAbort = (): void => {
      if (state.done) return;
      state.done = true;
      cleanup(state);
      const reason: unknown = signal.reason ?? new RequestAbortedError();
      if (hooks?.onAbort !== undefined) {
        try {
          settleOut(state, hooks.onAbort(ctx, reason), reason, true, (f) => {
            failFatal(state, f, reason, true);
          });
        } catch (fatal: unknown) {
          failFatal(state, fatal, reason, true);
        }
        return;
      }
      runErr(state, reason, true);
    };
    if (signal.aborted) {
      onAbort();
      return promise;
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

  return promise;
}
