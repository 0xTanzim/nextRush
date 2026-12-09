import type { Context, Next } from '@nextrush/types';
import { ExpressBridgeProtocolError, UnsupportedExpressApiError } from './errors';

export type ContinuationState =
  | 'idle'
  | 'continued'
  | 'terminated'
  | 'error'
  | 'protocolError';

function isDev(): boolean {
  return process.env.NODE_ENV !== 'production';
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function warnOnce(message: string): void {
  if (isDev()) {
    console.warn(message);
  }
}

export interface Continuation {
  readonly state: ContinuationState;
  readonly promise: Promise<void>;
  readonly expressNext: (err?: unknown) => void;
  markTerminated(): void;
  adoptReturn(result: unknown): void;
  fail(err: unknown): void;
}

interface ContinuationDeps {
  ctx: Context;
  downstream: Next;
  rawRes: { headersSent?: boolean };
}

export function createContinuation(deps: ContinuationDeps): Continuation {
  const { ctx, downstream, rawRes } = deps;

  let state: ContinuationState = 'idle';

  let resolvePromise!: () => void;
  let rejectPromise!: (err: unknown) => void;
  let settled = false;

  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  function settleResolve(): void {
    if (settled) return;
    settled = true;
    resolvePromise();
  }

  function settleReject(err: unknown): void {
    if (settled) return;
    settled = true;
    rejectPromise(err);
  }

  function markTerminated(): void {
    if (state !== 'idle') {
      warnOnce(
        '[express-bridge] response was already committed or next() already called; the later terminal write was ignored.'
      );
      return;
    }
    state = 'terminated';
    settleResolve();
  }

  function fail(err: unknown): void {
    if (state !== 'idle') {
      warnOnce(
        '[express-bridge] middleware failed after continuation already advanced; the error was ignored.'
      );
      return;
    }
    state = 'error';
    settleReject(toError(err));
  }

  function expressNext(err?: unknown): void {
    if (state !== 'idle') {
      warnOnce(
        '[express-bridge] next() called multiple times; the second call was ignored.'
      );
      return;
    }

    if (err === 'route' || err === 'router') {
      throw new UnsupportedExpressApiError(`next('${err}')`);
    }

    if (err !== undefined) {
      fail(err);
      return;
    }

    state = 'continued';
    Promise.resolve()
      .then(() => downstream())
      .then(
        () => {
          settleResolve();
        },
        (e: unknown) => {
          state = 'error';
          settleReject(toError(e));
        }
      );
  }

  function adoptReturn(result: unknown): void {
    if (result === null || result === undefined) {
      return;
    }
    const thenable = result as { then?: unknown };
    if (typeof thenable.then !== 'function') {
      return;
    }

    Promise.resolve(result).then(
      () => {
        if (state !== 'idle') return;
        if (ctx.responded || rawRes.headersSent === true) {
          markTerminated();
          return;
        }
        state = 'protocolError';
        settleReject(new ExpressBridgeProtocolError());
      },
      (e: unknown) => {
        fail(e);
      }
    );
  }

  return {
    get state() {
      return state;
    },
    promise,
    expressNext,
    markTerminated,
    adoptReturn,
    fail,
  };
}
