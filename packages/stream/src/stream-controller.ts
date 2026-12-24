import { type TelemetryObserver } from '@nextrush/types';

function toStreamWriteError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === 'string') return new Error(err);
  return new Error('Stream write failed', { cause: err });
}
import { STREAM_SINK_KEY } from '@nextrush/types/symbols';
import { monotonicNowMs } from '@nextrush/shared/time';
import { utf8ByteLength } from '@nextrush/shared/text';
import { StreamAbortedError, StreamError } from './errors';

const TEXT_ENCODER = new TextEncoder();
const RESOLVED_VOID: Promise<void> = Promise.resolve();
const rejectAborted = (): Promise<never> => Promise.reject(new StreamAbortedError());

const PREFER_ENCODE_SLAB = typeof (globalThis as { Bun?: unknown }).Bun === 'undefined';
const SLAB_BYTES = 4096;
const SLAB_MAX_TEXT_BYTES = 2048;

export { STREAM_SINK_KEY };

export interface StreamTelemetryBridge {
  readonly observer: TelemetryObserver;
  readonly token: unknown;
  readonly startMs: number;
  owned: boolean;
  claimOwnership(): void;
  releaseOwnership?(): void;
  finalize?(aborted: boolean, error?: unknown, statusOverride?: number, resBytes?: number): void;
}

export interface StreamSink {
  writeBytes(chunk: Uint8Array): Promise<void>;
  writeText(text: string): Promise<void>;
  close(): void;
  error(err: unknown): void;
  drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
}

export class StreamController {
  private readonly _baseSignal: AbortSignal;
  private _signalCtrl: AbortController | null = null;
  private _listenerAttached = false;

  private _rsController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private _sink: StreamSink | null = null;
  private _onFirstWrite: (() => void) | null = null;
  private _heartbeatMs = 0;
  private _heartbeatEmit: (() => Promise<void>) | null = null;
  private _heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private _lastWriteMs = 0;
  private _pullWaiters: (() => void)[] = [];
  private _pullWaitersHead = 0;
  private _abortCallbacks: (() => void)[] = [];
  private _slab: Uint8Array | null = null;
  private _slabOffset = 0;
  private _closed = false;
  private _aborted = false;
  private _streamObs: StreamTelemetryBridge | undefined = undefined;
  private _telemetryFirstTokenSent = false;
  private _bytesWritten = 0;
  private _streamFinalized = false;

  constructor(signal: AbortSignal) {
    this._baseSignal = signal;
    if (signal.aborted) {
      this._aborted = true;
    }
  }

  get signal(): AbortSignal {
    if (!this._aborted && !this._closed) {
      this._attachBaseListener();
    }
    if (this._signalCtrl === null) {
      const ctrl = new AbortController();
      this._signalCtrl = ctrl;
      if (this._aborted || this._baseSignal.aborted) {
        ctrl.abort(this._baseSignal.reason);
      }
    }
    return this._signalCtrl.signal;
  }

  get aborted(): boolean {
    return this._aborted || this._baseSignal.aborted;
  }

  private _attachBaseListener(): void {
    if (this._listenerAttached || this._baseSignal.aborted) return;
    this._listenerAttached = true;
    this._baseSignal.addEventListener('abort', this._onAbort, { once: true });
  }

  attach(controller: ReadableStreamDefaultController<Uint8Array>): void {
    this._rsController = controller;
  }

  attachSink(sink: StreamSink): void {
    this._sink = sink;
  }

  attachTelemetry(obs: StreamTelemetryBridge): void {
    this._streamObs = obs;
    obs.claimOwnership();
    this._attachBaseListener();
    if (this._aborted || this._baseSignal.aborted) {
      this._finalizeTelemetry(true);
    }
  }

  private _finalizeTelemetry(aborted: boolean, err?: unknown): void {
    const obs = this._streamObs;
    if (obs === undefined || this._streamFinalized) return;
    this._streamFinalized = true;
    const statusOverride = aborted ? 499 : err !== undefined ? 500 : undefined;
    if (typeof obs.finalize === 'function') {
      obs.finalize(aborted, err, statusOverride, this._bytesWritten);
    } else {
      obs.observer.onRequestEnd(obs.token, statusOverride ?? 200, 0, this._bytesWritten, aborted, err);
    }
  }

  onPull(): void {
    this._resolveOnePull();
  }

  setOnFirstWrite(fn: (() => void) | null): void {
    this._onFirstWrite = fn;
  }

  startHeartbeat(intervalMs: number, emit: () => Promise<void>): void {
    if (!(intervalMs > 0) || !Number.isFinite(intervalMs)) return;
    this._heartbeatMs = intervalMs;
    this._heartbeatEmit = emit;
    this._lastWriteMs = Date.now();
    this._scheduleHeartbeat(intervalMs);
  }

  private _scheduleHeartbeat(delayMs: number): void {
    if (this._heartbeatTimer !== null) {
      clearTimeout(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._heartbeatMs <= 0 || this._closed || this._aborted) return;
    this._heartbeatTimer = setTimeout(() => {
      this._heartbeatTimer = null;
      if (this._closed || this._aborted || this._heartbeatEmit === null) return;
      const elapsed = Date.now() - this._lastWriteMs;
      if (elapsed < this._heartbeatMs) {
        this._scheduleHeartbeat(this._heartbeatMs - elapsed);
        return;
      }
      this._lastWriteMs = Date.now();
      void this._heartbeatEmit().catch((err: unknown) => {
        if (err instanceof StreamAbortedError || this._closed || this._aborted) {
          this._closeState();
          return;
        }
        this.error(err);
      });
      this._scheduleHeartbeat(this._heartbeatMs);
    }, delayMs);
  }

  private _notifyWrite(isHeartbeat = false, itemCount = 1, byteLen = 0): void {
    if (this._onFirstWrite !== null) {
      const fn = this._onFirstWrite;
      this._onFirstWrite = null;
      fn();
    }
    if (this._heartbeatMs > 0) {
      this._lastWriteMs = Date.now();
    }
    const obs = this._streamObs;
    if (obs !== undefined) {
      this._bytesWritten += byteLen;
      if (!isHeartbeat) {
        if (!this._telemetryFirstTokenSent) {
          this._telemetryFirstTokenSent = true;
          const ttftMs = Math.max(0, monotonicNowMs() - obs.startMs);
          obs.observer.onStreamFirstToken?.(obs.token, ttftMs);
        }
        if (itemCount > 0) {
          obs.observer.onStreamTokens?.(obs.token, itemCount);
        }
      }
    }
  }

  private _closeState(): boolean {
    if (this._closed) return false;
    this._closed = true;
    this._slab = null;
    this._onFirstWrite = null;
    this._heartbeatMs = 0;
    this._heartbeatEmit = null;
    if (this._heartbeatTimer !== null) {
      clearTimeout(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._listenerAttached) {
      this._listenerAttached = false;
      this._baseSignal.removeEventListener('abort', this._onAbort);
    }
    this._resolveAllPulls();
    return true;
  }

  onCancel(_reason?: unknown): void {
    if (!this._closeState()) return;
    this._onAbort();
    this._finalizeTelemetry(true);
  }

  onAbort(fn: () => void): void {
    if (this.aborted) {
      fn();
      return;
    }
    this._attachBaseListener();
    this._abortCallbacks.push(fn);
  }

  private _isTerminated(): boolean {
    return this._closed || this._aborted || this._baseSignal.aborted;
  }

  enqueue(chunk: Uint8Array): Promise<void> {
    if (this._isTerminated()) return rejectAborted();
    this._notifyWrite(false, 1, this._streamObs !== undefined ? chunk.byteLength : 0);
    if (this._sink !== null) return this._sink.writeBytes(chunk);
    const controller = this._rsController;
    if (!controller) {
      return Promise.reject(
        new StreamError('STREAM_NOT_ATTACHED', 'StreamController is not attached to a stream.')
      );
    }
    const wasOpen = controller.desiredSize !== null;
    try {
      controller.enqueue(chunk);
    } catch (err) {
      if (!wasOpen || this._isTerminated()) {
        this._closed = true;
        this._aborted = true;
        return rejectAborted();
      }
      this._finishStream(true, err);
      return Promise.reject(toStreamWriteError(err));
    }
    if ((controller.desiredSize ?? 1) > 0) return RESOLVED_VOID;
    return this._waitForPull().then(() => {
      if (this.aborted || this._closed) throw new StreamAbortedError();
    });
  }

  enqueueText(text: string, itemCount = 1, isHeartbeat = false): Promise<void> {
    if (this._isTerminated()) return rejectAborted();
    if (this._sink !== null) {
      const byteLen = this._streamObs !== undefined ? utf8ByteLength(text) : 0;
      this._notifyWrite(isHeartbeat, itemCount, byteLen);
      return this._sink.writeText(text);
    }
    const controller = this._rsController;
    if (!controller) {
      return Promise.reject(
        new StreamError('STREAM_NOT_ATTACHED', 'StreamController is not attached to a stream.')
      );
    }
    const encoded = this._encodeText(text);
    this._notifyWrite(isHeartbeat, itemCount, this._streamObs !== undefined ? encoded.byteLength : 0);
    const wasOpen = controller.desiredSize !== null;
    try {
      controller.enqueue(encoded);
    } catch (err) {
      if (!wasOpen || this._isTerminated()) {
        this._closed = true;
        this._aborted = true;
        return rejectAborted();
      }
      this._finishStream(true, err);
      return Promise.reject(toStreamWriteError(err));
    }
    if ((controller.desiredSize ?? 1) > 0) return RESOLVED_VOID;
    return this._waitForPull().then(() => {
      if (this.aborted || this._closed) throw new StreamAbortedError();
    });
  }

  private _encodeText(text: string): Uint8Array {
    const maxBytes = text.length * 3;
    if (!PREFER_ENCODE_SLAB || maxBytes > SLAB_MAX_TEXT_BYTES) {
      return TEXT_ENCODER.encode(text);
    }
    let slab = this._slab;
    if (slab === null || this._slabOffset + maxBytes > slab.length) {
      slab = new Uint8Array(SLAB_BYTES);
      this._slab = slab;
      this._slabOffset = 0;
    }
    const { written } = TEXT_ENCODER.encodeInto(text, slab.subarray(this._slabOffset));
    const view = slab.subarray(this._slabOffset, this._slabOffset + written);
    this._slabOffset += written;
    return view;
  }

  normalize<T>(source: AsyncIterable<T> | ReadableStream<T>): AsyncIterator<T> {
    if (Symbol.asyncIterator in source) {
      return (source as AsyncIterable<T>)[Symbol.asyncIterator]();
    }
    const reader = (source as ReadableStream<T>).getReader();
    let done = false;
    return {
      async next(): Promise<IteratorResult<T>> {
        const res = await reader.read();
        if (res.done) {
          done = true;
          reader.releaseLock();
          return { done: true, value: undefined as never };
        }
        return { done: false, value: res.value };
      },
      async return(): Promise<IteratorResult<T>> {
        try {
          if (!done) {
            done = true;
            await reader.cancel();
          }
        } finally {
          reader.releaseLock();
        }
        return { done: true, value: undefined as never };
      },
    };
  }

  private _finishStream(errored: boolean, err?: unknown): void {
    if (!this._closeState()) return;
    let telErr: unknown;
    let hasTelErr = false;
    try {
      this._finalizeTelemetry(this._aborted, err);
    } catch (caught: unknown) {
      telErr = caught;
      hasTelErr = true;
    }
    if (this._sink !== null) {
      try {
        if (errored) this._sink.error(err);
        else this._sink.close();
      } catch (sinkErr: unknown) {
        if (!hasTelErr) throw sinkErr;
      }
    } else if (this._rsController) {
      try {
        if (errored) this._rsController.error(err);
        else this._rsController.close();
      } catch {
        void 0;
      }
    }
    if (hasTelErr) throw telErr;
  }

  close(): void {
    this._finishStream(false);
  }

  discard(): void {
    if (!this._streamFinalized) {
      this._streamObs?.releaseOwnership?.();
    }
    this._streamObs = undefined;
    this._abortCallbacks = [];
    if (!this._closeState()) return;
    this._closed = false;
    this._attachBaseListener();
    if (this._rsController !== null) {
      try {
        this._rsController.close();
      } catch {
        void 0;
      }
    }
  }

  error(err: unknown): void {
    this._finishStream(true, err);
  }

  private _onAbort = (): void => {
    this._aborted = true;
    let telErr: unknown;
    let hasTelErr = false;
    try {
      this._finalizeTelemetry(true);
    } catch (caught: unknown) {
      telErr = caught;
      hasTelErr = true;
    }
    if (this._signalCtrl !== null && !this._signalCtrl.signal.aborted) {
      this._signalCtrl.abort(this._baseSignal.reason);
    }
    this._resolveAllPulls();
    const callbacks = this._abortCallbacks;
    this._abortCallbacks = [];
    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        void 0;
      }
    }
    if (hasTelErr) throw telErr;
  };

  private _resolveOnePull(): void {
    const waiters = this._pullWaiters;
    if (this._pullWaitersHead >= waiters.length) return;
    const resolve = waiters[this._pullWaitersHead++]!;
    if (this._pullWaitersHead >= waiters.length) {
      waiters.length = 0;
      this._pullWaitersHead = 0;
    }
    resolve();
  }

  private _resolveAllPulls(): void {
    const waiters = this._pullWaiters;
    const head = this._pullWaitersHead;
    if (head >= waiters.length) return;
    this._pullWaiters = [];
    this._pullWaitersHead = 0;
    for (let i = head; i < waiters.length; i++) {
      waiters[i]!();
    }
  }

  private _waitForPull(): Promise<void> {
    this._attachBaseListener();
    return new Promise<void>((resolve) => {
      this._pullWaiters.push(resolve);
    });
  }
}
