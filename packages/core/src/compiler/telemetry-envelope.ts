import { CAUGHT_ERROR_KEY } from '@nextrush/errors/structured';
import {
  INGRESS_TIME_KEY,
  RAW_ABORTED_KEY,
  RAW_CLOSE_TARGET_KEY,
  RAW_SIGNAL_KEY,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CARRIER_KEY,
  TIMED_OUT_KEY,
} from '@nextrush/stage-meta';
import type { Context, TelemetryCarrier, TelemetryEnvelopeHooks, TelemetryObserver } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { monotonicNowMs as nowMs } from '@nextrush/http-codec/time';

const BRIDGE_POOL_CAP = 64;
const BRIDGE_POOL: TelemetryCarrierImpl[] = [];
const warnedMissingHooks = new Set<string>();

export function resetPartialObserverWarning(): void {
  warnedMissingHooks.clear();
}

interface CloseTarget {
  readonly writableFinished?: boolean;
  once(event: 'close', fn: () => void): void;
  off?(event: 'close', fn: () => void): void;
  removeListener?(event: 'close', fn: () => void): void;
}

class TelemetryCarrierImpl implements TelemetryCarrier {
  observer: TelemetryObserver;
  token: unknown;
  startMs: number;
  owned = false;
  finalized = false;
  abortedInFlight = false;
  dispatchSettled = false;
  private disconnectAttached = false;
  disconnectEnabled = false;
  private onClose: (() => void) | undefined;
  private closeTarget: CloseTarget | undefined;
  private abortSignal: AbortSignal | undefined;
  private onAbort: (() => void) | undefined;
  private ctx: Context | undefined;

  constructor(observer: TelemetryObserver, token: unknown, startMs: number) {
    this.observer = observer;
    this.token = token;
    this.startMs = startMs;
  }

  claimOwnership(): void {
    this.owned = true;
    this.detachDisconnect();
  }

  releaseOwnership(): void {
    if (this.finalized || !this.owned) return;
    this.owned = false;
    if (this.disconnectEnabled && this.ctx !== undefined) {
      this.attachDisconnect(this.ctx);
    }
  }

  bindContext(ctx: Context): void {
    this.ctx = ctx;
  }

  attachDisconnect(ctx: Context): void {
    this.ctx = ctx;
    if (this.finalized) return;
    this.disconnectEnabled = true;
    if (this.disconnectAttached || this.owned) return;
    this.disconnectAttached = true;
    const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
    const closeTarget = rec[RAW_CLOSE_TARGET_KEY] as CloseTarget | undefined;
    if (closeTarget !== undefined && typeof closeTarget.once === 'function') {
      this.onClose = (): void => {
        if (this.owned || this.finalized) return;
        if (closeTarget.writableFinished || rec[TIMED_OUT_KEY] === true) return;
        this.finalize(true, undefined, 499);
      };
      this.closeTarget = closeTarget;
      closeTarget.once('close', this.onClose);
      return;
    }
    const rawSignal = rec[RAW_SIGNAL_KEY] as AbortSignal | undefined;
    const signal = rawSignal ?? (ctx as { signal?: AbortSignal }).signal;
    if (signal !== undefined) {
      this.abortSignal = signal;
      this.onAbort = (): void => {
        if (this.owned || this.finalized) return;
        if (rec[TIMED_OUT_KEY] === true) return;
        this.finalize(true, undefined, 499);
      };
      signal.addEventListener('abort', this.onAbort, { once: true });
    }
  }

  private detachDisconnect(): void {
    if (this.onClose !== undefined && this.closeTarget !== undefined) {
      this.closeTarget.off?.('close', this.onClose);
      this.closeTarget.removeListener?.('close', this.onClose);
    }
    if (this.onAbort !== undefined && this.abortSignal !== undefined) {
      this.abortSignal.removeEventListener('abort', this.onAbort);
    }
    this.onClose = undefined;
    this.closeTarget = undefined;
    this.onAbort = undefined;
    this.abortSignal = undefined;
    this.disconnectAttached = false;
  }

  finalize(aborted: boolean, error?: unknown, statusOverride?: number, resBytes?: number): void {
    if (this.finalized) return;
    this.finalized = true;
    if (aborted) this.abortedInFlight = true;
    this.detachDisconnect();
    const ctx = this.ctx;
    if (ctx !== undefined) {
      const rec = ctx as unknown as Record<symbol, unknown>;
      rec[TELEMETRY_CARRIER_KEY] = undefined;
      rec[STREAM_OBSERVER_KEY] = undefined;
    }
    let status = statusOverride ?? (ctx?.status ?? 200);
    if (aborted && ctx !== undefined && (!ctx.status || ctx.status === 200)) {
      status = statusOverride ?? 499;
      if (status === 499) ctx.status = 499;
    } else if (statusOverride === 499 && ctx !== undefined) {
      ctx.status = 499;
    }
    let endError = error;
    if (
      endError === undefined &&
      !aborted &&
      status >= 500 &&
      ctx !== undefined
    ) {
      endError = (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY];
    }
    try {
      this.observer.onRequestEnd(
        this.token,
        status,
        ctx !== undefined ? readReqContentLength(ctx) : 0,
        resBytes ?? 0,
        aborted,
        endError
      );
    } finally {
      this.ctx = undefined;
      if (this.dispatchSettled) releaseCarrier(this);
    }
  }
}

function readReqContentLength(ctx: Context): number {
  const fastLen = (ctx as { readonly bodyLength?: number }).bodyLength;
  if (typeof fastLen === 'number') return fastLen;
  if ('bodyLength' in ctx) return 0;
  if (typeof ctx.get !== 'function') return 0;
  const raw = ctx.get('content-length');
  if (raw === undefined || raw.length === 0) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function acquireCarrier(
  observer: TelemetryObserver,
  token: unknown,
  startMs: number
): TelemetryCarrierImpl {
  const pooled = BRIDGE_POOL.pop();
  if (pooled !== undefined) {
    pooled.observer = observer;
    pooled.token = token;
    pooled.startMs = startMs;
    pooled.owned = false;
    pooled.finalized = false;
    pooled.abortedInFlight = false;
    pooled.dispatchSettled = false;
    pooled.disconnectEnabled = false;
    return pooled;
  }
  return new TelemetryCarrierImpl(observer, token, startMs);
}

function releaseCarrier(carrier: TelemetryCarrierImpl): void {
  if (carrier.owned || carrier.abortedInFlight || !carrier.finalized || !carrier.dispatchSettled) return;
  carrier.token = undefined;
  carrier.observer = undefined as unknown as TelemetryObserver;
  if (BRIDGE_POOL.length < BRIDGE_POOL_CAP) {
    BRIDGE_POOL.push(carrier);
  }
}

export interface TelemetryEnvelopeOptions {
  readonly observer: TelemetryObserver;
  readonly hooks?: TelemetryEnvelopeHooks;
  readonly runnerManagedErrors?: boolean;
  readonly isProduction?: boolean;
}

export function createTelemetryEnvelope(
  options: TelemetryEnvelopeOptions
): (inner: (ctx: Context) => Promise<void>) => (ctx: Context) => Promise<void> {
  const { observer, hooks, runnerManagedErrors, isProduction } = options;
  const missingStart = typeof observer.onRequestStart !== 'function';
  const missingEnd = typeof observer.onRequestEnd !== 'function';
  if (missingStart || missingEnd) {
    const missing =
      missingStart && missingEnd
        ? 'onRequestStart and onRequestEnd'
        : missingStart
          ? 'onRequestStart'
          : 'onRequestEnd';
    if (isProduction !== true && !warnedMissingHooks.has(missing)) {
      warnedMissingHooks.add(missing);
      console.warn(
        `[@nextrush/core] telemetry observer missing ${missing}; telemetry envelope disabled.`
      );
    }
    return (inner) => inner;
  }

  return (inner) => {
    return (ctx: Context): Promise<void> => {
      const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
      const ingressMs = rec[INGRESS_TIME_KEY];
      const startMs = typeof ingressMs === 'number' && ingressMs >= 0 ? ingressMs : nowMs();
      const token = observer.onRequestStart(ctx, startMs * 1_000_000);
      const sampled =
        hooks?.isSampled?.(token) ??
        (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
          ?.sampled ??
        true;
      const carrier = acquireCarrier(observer, token, startMs);
      carrier.bindContext(ctx);
      const symRec = ctx as unknown as Record<symbol, unknown>;
      symRec[TELEMETRY_CARRIER_KEY] = carrier;
      symRec[STREAM_OBSERVER_KEY] = carrier;
      if (sampled) {
        carrier.attachDisconnect(ctx);
      }

      let res: unknown;
      try {
        if (sampled && typeof hooks?.runInContext === 'function') {
          const state: { invoked: boolean; result: Promise<void> | undefined } = {
            invoked: false,
            result: undefined,
          };
          const hookRes: unknown = hooks.runInContext(token, () => {
            if (!state.invoked) {
              state.invoked = true;
              state.result = inner(ctx);
            }
            return state.result;
          });
          const hookThenable =
            hookRes !== null &&
            hookRes !== undefined &&
            typeof (hookRes as PromiseLike<unknown>).then === 'function';
          if (hookThenable) {
            const innerRes = state.result;
            if (
              state.invoked &&
              innerRes !== undefined &&
              hookRes !== innerRes &&
              typeof (innerRes as PromiseLike<unknown>).then === 'function'
            ) {
              res = Promise.all([innerRes, hookRes as PromiseLike<unknown>]);
            } else {
              res = hookRes;
            }
          } else {
            res = state.invoked ? state.result : hookRes;
          }
        } else {
          res = inner(ctx);
        }
      } catch (err: unknown) {
        if (runnerManagedErrors) {
          carrier.dispatchSettled = true;
          throw err;
        }
        try {
          if (!carrier.owned) carrier.finalize(false, err);
        } finally {
          if (!carrier.owned && !carrier.abortedInFlight) releaseCarrier(carrier);
        }
        throw err;
      }

      if (
        res === RESOLVED_PROMISE ||
        res === undefined ||
        typeof (res as PromiseLike<void>).then !== 'function'
      ) {
        let syncAborted = false;
        if (sampled) {
          const rawAborted = rec[RAW_ABORTED_KEY];
          if (typeof rawAborted === 'boolean') {
            syncAborted = rawAborted;
          } else {
            const rawSignal = rec[RAW_SIGNAL_KEY] as AbortSignal | undefined;
            if (rawSignal !== undefined) {
              syncAborted = rawSignal.aborted;
            }
          }
        }
        try {
          if (!carrier.owned) {
            carrier.finalize(syncAborted);
          }
        } finally {
          carrier.dispatchSettled = true;
          if (!carrier.owned && !carrier.abortedInFlight) releaseCarrier(carrier);
        }
        return RESOLVED_PROMISE;
      }

      return (res as Promise<void>).then(
        () => {
          try {
            if (!carrier.owned) carrier.finalize(false);
          } finally {
            carrier.dispatchSettled = true;
            if (!carrier.owned && !carrier.abortedInFlight) releaseCarrier(carrier);
          }
        },
        (err: unknown) => {
          if (runnerManagedErrors) {
            carrier.dispatchSettled = true;
            throw err;
          }
          try {
            if (!carrier.owned) carrier.finalize(false, err);
          } finally {
            carrier.dispatchSettled = true;
            if (!carrier.owned && !carrier.abortedInFlight) releaseCarrier(carrier);
          }
          throw err;
        }
      );
    };
  };
}

export function readTelemetryCarrier(
  ctx: Context
): TelemetryCarrierImpl | undefined {
  return (ctx as unknown as Partial<Record<symbol, TelemetryCarrierImpl | undefined>>)[
    TELEMETRY_CARRIER_KEY
  ];
}

export function finalizeTelemetryCarrier(
  ctx: Context,
  statusCode: number,
  error?: unknown
): void {
  const carrier = readTelemetryCarrier(ctx);
  if (carrier === undefined) return;
  if (carrier.owned) return;
  carrier.finalize(statusCode === 499, error, statusCode);
}
