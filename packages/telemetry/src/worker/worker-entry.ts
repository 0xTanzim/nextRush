import { describeThrownRecord } from '../core/span-record';
/// <reference types="node" />
import { gzipSync } from 'node:zlib';
import { isMainThread, parentPort } from 'node:worker_threads';

import { HistogramBank, type HistogramSlotData } from '../core/histogram-bank';
import type { SpanExportRecord, TelemetrySink } from '../core/types';
import { postPayloadWithTransfer, type MessagePortLike } from './slab-pool';
import { SpscRingBuffer, type CachePaddingStride } from './spsc-ring';

export interface RegisterRingMessage {
  readonly type: 'register-ring';
  readonly workerId: number;
  readonly ringBuffer: SharedArrayBuffer;
  readonly capacityBytes?: number;
  readonly paddingBytes?: CachePaddingStride;
  readonly maxQueueSize?: number;
  readonly maxQueueBytes?: number;
  readonly histogramBuffer?: SharedArrayBuffer;
  readonly slotCount?: number;
}

export interface UnregisterRingMessage {
  readonly type: 'unregister-ring';
  readonly workerId: number;
}

export interface FlushRequestMessage {
  readonly type: 'flush';
  readonly requestId: number;
  readonly timeoutMs?: number;
}

export interface ShutdownRequestMessage {
  readonly type: 'shutdown';
  readonly requestId: number;
  readonly timeoutMs?: number;
}

export interface MetricsRequestMessage {
  readonly type: 'metrics-request';
  readonly requestId: number;
  readonly compressGzip?: boolean;
}

export type WorkerControlMessage =
  | RegisterRingMessage
  | UnregisterRingMessage
  | FlushRequestMessage
  | ShutdownRequestMessage
  | MetricsRequestMessage;

export interface TelemetryWorkerRuntimeOptions {
  readonly sinks?: readonly TelemetrySink[];
  readonly heartbeatIntervalMs?: number;
  readonly drainBatchSize?: number;
  readonly onSpanDecoded?: (workerId: number, payload: Uint8Array) => void;
}

interface WorkerSlotEntry {
  readonly workerId: number;
  readonly ring: SpscRingBuffer;
  readonly histogramBank?: HistogramBank;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

function decodeSpanRecord(payload: Uint8Array): SpanExportRecord | undefined {
  try {
    const json = textDecoder.decode(payload);
    const parsed = JSON.parse(json) as Partial<SpanExportRecord>;
    if (
      typeof parsed.traceId === 'string' &&
      typeof parsed.spanId === 'string' &&
      typeof parsed.name === 'string'
    ) {
      return parsed as SpanExportRecord;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          resolve(fallback);
        }, timeoutMs);
        if (typeof timer === 'object' && 'unref' in timer) {
          timer.unref();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface WorkerStats {
  readonly decodeErrors: number;
  readonly workerSinkErrors: number;
}

export interface TelemetryWorkerRuntime {
  handleMessage(msg: WorkerControlMessage): Promise<void>;
  drainAll(): number;
  aggregateSlot(slotIndex: number): HistogramSlotData | undefined;
  stats(): WorkerStats;
  stop(): void;
}

export function createTelemetryWorkerRuntime(
  port: MessagePortLike,
  options: TelemetryWorkerRuntimeOptions = {},
): TelemetryWorkerRuntime {
  const entries = new Map<number, WorkerSlotEntry>();
  const sinks = options.sinks ?? [];
  const drainBatchSize = Math.max(1, options.drainBatchSize ?? 256);
  const heartbeatIntervalMs = Math.max(50, options.heartbeatIntervalMs ?? 1000);
  let decodeErrors = 0;
  let workerSinkErrors = 0;

  const stats = (): WorkerStats => ({
    decodeErrors,
    workerSinkErrors,
  });

  const drainAll = (): number => {
    let total = 0;
    for (const entry of entries.values()) {
      for (let round = 0; round < 16; round++) {
        const drained = entry.ring.drain(drainBatchSize, (payload) => {
          try {
            options.onSpanDecoded?.(entry.workerId, payload);
            if (sinks.length > 0) {
              const span = decodeSpanRecord(payload);
              if (span) {
                for (const sink of sinks) {
                  try {
                    sink.onSpan?.(span);
                  } catch {
                    workerSinkErrors++;
                  }
                }
              } else {
                decodeErrors++;
              }
            }
          } catch {
            decodeErrors++;
          }
        });
        total += drained;
        if (drained < drainBatchSize) break;
      }
    }
    return total;
  };

  const aggregateSlot = (slotIndex: number): HistogramSlotData | undefined => {
    let buckets: Uint32Array | undefined;
    let count = 0;
    let sumMs = 0;
    let maxMs = 0;
    let reqBytes = 0;
    let resBytes = 0;

    for (const entry of entries.values()) {
      if (!entry.histogramBank || slotIndex >= entry.histogramBank.slotCount) continue;
      const slot = entry.histogramBank.readSlot(slotIndex);
      buckets ??= new Uint32Array(slot.buckets.length);
      for (let i = 0; i < buckets.length; i++) {
        buckets[i] = ((buckets[i] ?? 0) + (slot.buckets[i] ?? 0)) >>> 0;
      }
      count += slot.count;
      sumMs += slot.sumMs;
      if (slot.maxMs > maxMs) maxMs = slot.maxMs;
      reqBytes += slot.reqBytes;
      resBytes += slot.resBytes;
    }

    if (!buckets) return undefined;
    return { buckets, count, sumMs, maxMs, reqBytes, resBytes };
  };

  const heartbeatTimer = setInterval(() => {
    drainAll();
    port.postMessage({ type: 'heartbeat', timestampMs: Date.now() });
  }, heartbeatIntervalMs);

  if (typeof heartbeatTimer === 'object' && 'unref' in heartbeatTimer) {
    heartbeatTimer.unref();
  }

  const stop = (): void => {
    clearInterval(heartbeatTimer);
  };

  const handleMessage = async (msg: WorkerControlMessage): Promise<void> => {
    switch (msg.type) {
      case 'register-ring': {
        const ring = new SpscRingBuffer({
          buffer: msg.ringBuffer,
          capacityBytes: msg.capacityBytes,
          paddingBytes: msg.paddingBytes ?? 64,
          maxQueueSize: msg.maxQueueSize,
          maxQueueBytes: msg.maxQueueBytes,
        });
        const histogramBank =
          msg.histogramBuffer && msg.slotCount
            ? new HistogramBank({
                buffer: msg.histogramBuffer,
                slotCount: msg.slotCount,
              })
            : undefined;
        entries.set(msg.workerId, {
          workerId: msg.workerId,
          ring,
          histogramBank,
        });
        break;
      }

      case 'unregister-ring': {
        entries.delete(msg.workerId);
        break;
      }

      case 'metrics-request': {
        const ringStats = [...entries.values()].map((e) => ({
          workerId: e.workerId,
          ...e.ring.stats(),
        }));
        const raw = textEncoder.encode(
          JSON.stringify({ rings: ringStats, workerStats: stats() }),
        );
        const payload = msg.compressGzip ? new Uint8Array(gzipSync(raw)) : raw;
        postPayloadWithTransfer(port, payload, {
          type: 'metrics-response',
          requestId: msg.requestId,
          gzip: Boolean(msg.compressGzip),
        });
        break;
      }

      case 'flush': {
        const processed = drainAll();
        const timeoutMs = msg.timeoutMs ?? 2000;
        const errors: string[] = [];
        let flushed = true;

        if (sinks.length > 0) {
          const results = await Promise.all(
            sinks.map((sink) =>
              sink.flush
                ? withTimeout(
                    sink.flush(timeoutMs).then(() => true),
                    timeoutMs,
                    false,
                  ).catch((err: unknown) => {
                    errors.push(describeThrownRecord(err).message);
                    return false;
                  })
                : Promise.resolve(true),
            ),
          );
          flushed = results.every(Boolean);
        }

        port.postMessage({
          type: 'flush-ack',
          requestId: msg.requestId,
          flushed,
          processed,
          errors,
        });
        break;
      }

      case 'shutdown': {
        drainAll();
        stop();
        const timeoutMs = msg.timeoutMs ?? 2000;
        if (sinks.length > 0) {
          await Promise.all(
            sinks.map((sink) =>
              sink.shutdown
                ? withTimeout(sink.shutdown(timeoutMs), timeoutMs, undefined).catch(() => undefined)
                : Promise.resolve(),
            ),
          );
        }
        port.postMessage({
          type: 'shutdown-ack',
          requestId: msg.requestId,
        });
        break;
      }
    }
  };

  return {
    handleMessage,
    drainAll,
    aggregateSlot,
    stats,
    stop,
  };
}

if (!isMainThread && parentPort !== null) {
  const port = parentPort;
  const runtime = createTelemetryWorkerRuntime({
    postMessage: (value, transfer) => {
      if (transfer && transfer.length > 0) {
        port.postMessage(value, [...transfer]);
      } else {
        port.postMessage(value);
      }
    },
  });

  port.on('message', (msg: WorkerControlMessage) => {
    runtime.handleMessage(msg).catch((err: unknown) => {
      port.postMessage({
        type: 'worker-error',
        error: describeThrownRecord(err).message,
      });
    });
  });
}
