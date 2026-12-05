/**
 * @nextrush/stream - StreamController
 *
 * The single internal component that owns streaming lifecycle: abort tracking,
 * enqueue, cooperative backpressure, source normalization, and close/cleanup.
 * The protocol writers ({@link TextWriter}/{@link SSEWriter}/{@link NDJSONWriter})
 * are thin formatting wrappers over this — they never touch lifecycle directly.
 *
 * See docs/RFC/request-data/003-stream.md §5.
 *
 * @packageDocumentation
 */

import { StreamAbortedError } from './errors';

const TEXT_ENCODER = new TextEncoder();
const RESOLVED_VOID: Promise<void> = Promise.resolve();
const rejectAborted = (): Promise<never> => Promise.reject(new StreamAbortedError());
// V8's TextEncoder.encode() crosses JS->C++ per call; Bun's Zig SIMD encoder is faster natively.
const PREFER_ENCODE_SLAB = typeof (globalThis as { Bun?: unknown }).Bun === 'undefined';
const SLAB_BYTES = 4096;
const SLAB_MAX_TEXT_BYTES = 2048;

export const STREAM_SINK_KEY = Symbol.for('nr.streamSink');

export interface StreamSink {
  writeBytes(chunk: Uint8Array): Promise<void>;
  writeText(text: string): Promise<void>;
  close(): void;
  error(err: unknown): void;
  drive(run: () => Promise<void>, onCancel: () => void): Promise<void>;
}

/**
 * Owns the underlying `ReadableStream` controller and all streaming lifecycle.
 *
 * @remarks
 * One instance per streaming response, shared by exactly one writer.
 */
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
  private _pullResolve: (() => void) | null = null;
  private _abortCallbacks: (() => void)[] = [];
  private _slab: Uint8Array | null = null;
  private _slabOffset = 0;
  private _closed = false;
  private _aborted = false;

  constructor(signal: AbortSignal) {
    this._baseSignal = signal;
    if (signal.aborted) {
      this._aborted = true;
    }
  }

  /** Fires when the client disconnects or the consumer cancels the stream. */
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

  /** `true` once the client has disconnected. */
  get aborted(): boolean {
    return this._aborted || this._baseSignal.aborted;
  }

  private _attachBaseListener(): void {
    if (this._listenerAttached || this._baseSignal.aborted) return;
    this._listenerAttached = true;
    this._baseSignal.addEventListener('abort', this._onAbort, { once: true });
  }

  /**
   * @internal Wire the underlying `ReadableStream` controller. Called once from
   * the stream's `start()`.
   */
  attach(controller: ReadableStreamDefaultController<Uint8Array>): void {
    this._rsController = controller;
  }

  /**
   * @internal Wire a native adapter push sink (`L2` capability).
   */
  attachSink(sink: StreamSink): void {
    this._sink = sink;
  }

  /**
   * @internal Release a pending backpressure wait. Called from the stream's
   * `pull()` when the consumer is ready for more data.
   */
  onPull(): void {
    this._resolvePull();
  }

  /**
   * @internal Register a one-shot hook invoked synchronously on the first write.
   */
  setOnFirstWrite(fn: (() => void) | null): void {
    this._onFirstWrite = fn;
  }

  /**
   * @internal Start an idle-resetting heartbeat timer for long-lived SSE streams.
   */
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
      void this._heartbeatEmit().catch(() => undefined);
      this._scheduleHeartbeat(this._heartbeatMs);
    }, delayMs);
  }

  private _notifyWrite(): void {
    if (this._onFirstWrite !== null) {
      const fn = this._onFirstWrite;
      this._onFirstWrite = null;
      fn();
    }
    if (this._heartbeatMs > 0) {
      this._lastWriteMs = Date.now();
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
    this._resolvePull();
    return true;
  }

  /**
   * @internal Called when the consumer cancels the read side (e.g. client disconnect).
   */
  onCancel(_reason?: unknown): void {
    if (!this._closeState()) return;
    this._onAbort();
  }

  /**
   * Register a cleanup callback invoked once when the client disconnects.
   * Invoked immediately if already aborted.
   */
  onAbort(fn: () => void): void {
    if (this.aborted) {
      fn();
      return;
    }
    this._attachBaseListener();
    this._abortCallbacks.push(fn);
  }

  /**
   * Enqueue raw bytes, applying cooperative backpressure.
   *
   * @throws StreamAbortedError if the client has disconnected.
   */
  enqueue(chunk: Uint8Array): Promise<void> {
    if (this._closed || this._aborted || this._baseSignal.aborted) return rejectAborted();
    this._notifyWrite();
    if (this._sink !== null) return this._sink.writeBytes(chunk);
    const controller = this._rsController;
    if (!controller) return Promise.reject(new Error('StreamController is not attached to a stream.'));
    try {
      controller.enqueue(chunk);
    } catch {
      this._closed = true;
      this._aborted = true;
      return rejectAborted();
    }
    if ((controller.desiredSize ?? 1) > 0) return RESOLVED_VOID;
    return this._waitForPull().then(() => {
      if (this.aborted || this._closed) throw new StreamAbortedError();
    });
  }

  enqueueText(text: string): Promise<void> {
    if (this._closed || this._aborted || this._baseSignal.aborted) return rejectAborted();
    this._notifyWrite();
    if (this._sink !== null) return this._sink.writeText(text);
    const controller = this._rsController;
    if (!controller) return Promise.reject(new Error('StreamController is not attached to a stream.'));
    try {
      controller.enqueue(this._encodeText(text));
    } catch {
      this._closed = true;
      this._aborted = true;
      return rejectAborted();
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

  /**
   * Normalize any accepted source shape to a single async-iterator.
   *
   * @remarks
   * The one and only place that branches on source type. `AsyncIterable`
   * (including Node `Readable`, which implements `Symbol.asyncIterator`) is used
   * directly; a bare Web `ReadableStream` is adapted via its reader.
   */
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
    if (this._sink !== null) {
      if (errored) this._sink.error(err);
      else this._sink.close();
      return;
    }
    if (!this._rsController) return;
    try {
      if (errored) this._rsController.error(err);
      else this._rsController.close();
    } catch {
      // Already closed or errored by the consumer.
    }
  }

  /** Close the underlying stream cleanly. Idempotent. */
  close(): void {
    this._finishStream(false);
  }

  /** Error the underlying stream. Idempotent. */
  error(err: unknown): void {
    this._finishStream(true, err);
  }

  private _onAbort = (): void => {
    this._aborted = true;
    if (this._signalCtrl !== null && !this._signalCtrl.signal.aborted) {
      this._signalCtrl.abort(this._baseSignal.reason);
    }
    this._resolvePull();
    const callbacks = this._abortCallbacks;
    this._abortCallbacks = [];
    for (const cb of callbacks) {
      try {
        cb();
      } catch {
        // Cleanup callbacks must not break the abort path.
      }
    }
  };

  private _resolvePull(): void {
    const resolve = this._pullResolve;
    if (resolve) {
      this._pullResolve = null;
      resolve();
    }
  }

  private _waitForPull(): Promise<void> {
    this._attachBaseListener();
    return new Promise<void>((resolve) => {
      this._pullResolve = resolve;
    });
  }
}
