import { TelemetryError } from '../core/errors';
import { describeThrownRecord } from '../core/span-record';
import { HISTOGRAM_SLOT_BYTES, HistogramBank, type HistogramSlotData } from '../core/histogram-bank';
import type { SpanExportRecord, TelemetrySink } from '../core/types';
import {
  SpscRingBuffer,
  computeSpscHeaderBytes,
  type CachePaddingStride,
  type SpscRingOptions,
  type SpscRingStats,
} from './spsc-ring';
import {
  TelemetryWorkerSupervisor,
  type SupervisorOptions,
  type SupervisorStatus,
} from './supervisor';

export interface SharedTelemetryHubOptions extends SupervisorOptions {
  readonly defaultRingBytes?: number;
  readonly defaultPaddingBytes?: CachePaddingStride;
  readonly defaultMaxQueueSize?: number;
  readonly defaultMaxQueueBytes?: number;
  readonly defaultSlotCount?: number;
  readonly sinks?: readonly TelemetrySink[];
  readonly onSpanDecoded?: (workerId: number, payload: Uint8Array) => void;
}

export interface RegisteredWorkerChannel {
  readonly workerId: number;
  readonly ring: SpscRingBuffer;
  readonly histogramBank?: HistogramBank;
  unregister(): void;
}

export interface SharedTelemetryHubStats {
  readonly supervisor: SupervisorStatus;
  readonly registeredWorkers: number;
  readonly rings: readonly ({ readonly workerId: number } & SpscRingStats)[];
}

export interface SharedTelemetryHub {
  start(): void;
  registerWorker(
    workerId?: number,
    options?: SpscRingOptions & { readonly slotCount?: number },
  ): RegisteredWorkerChannel;
  aggregateSlot(slotIndex: number): HistogramSlotData | undefined;
  flush(timeoutMs?: number): Promise<{
    readonly flushed: boolean;
    readonly processed: number;
    readonly errors: readonly string[];
  }>;
  shutdown(timeoutMs?: number): Promise<void>;
  stats(): SharedTelemetryHubStats;
}

const textDecoder = new TextDecoder();

function decodeSpanRecord(payload: Uint8Array): SpanExportRecord | undefined {
  try {
    const parsed = JSON.parse(textDecoder.decode(payload)) as Partial<SpanExportRecord>;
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

export function createSharedTelemetryHub(
  options: SharedTelemetryHubOptions = {},
): SharedTelemetryHub {
  const channels = new Map<number, RegisteredWorkerChannel>();
  const sinks = options.sinks ?? [];
  let nextWorkerId = 1;

  const inlineDrainAll = (): { processed: number; errors: string[] } => {
    let processed = 0;
    const errors: string[] = [];
    for (const ch of channels.values()) {
      for (let round = 0; round < 16; round++) {
        const drained = ch.ring.drain(256, (payload) => {
          try {
            options.onSpanDecoded?.(ch.workerId, payload);
            if (sinks.length > 0) {
              const span = decodeSpanRecord(payload);
              if (span) {
                for (const sink of sinks) {
                  try {
                    sink.onSpan?.(span);
                  } catch (err: unknown) {
                    errors.push(describeThrownRecord(err).message);
                  }
                }
              } else {
                errors.push(`Worker ${String(ch.workerId)}: failed to decode span payload`);
              }
            }
          } catch (err: unknown) {
            errors.push(describeThrownRecord(err).message);
          }
        });
        processed += drained;
        if (drained < 256) break;
      }
    }
    return { processed, errors };
  };

  const supervisor = new TelemetryWorkerSupervisor({
    ...options,
    onDegradeToInline: (reason) => {
      inlineDrainAll();
      options.onDegradeToInline?.(reason);
    },
  });

  const start = (): void => {
    supervisor.start();
  };

  const registerWorker = (
    explicitId?: number,
    ringOpts: SpscRingOptions & { readonly slotCount?: number } = {},
  ): RegisteredWorkerChannel => {
    const workerId = explicitId ?? nextWorkerId++;
    if (channels.has(workerId)) {
      throw new TelemetryError(
        'TELEMETRY_WORKER_ALREADY_REGISTERED',
        `SharedTelemetryHub: workerId ${String(workerId)} is already registered`,
        { status: 409 },
      );
    }

    const paddingBytes = ringOpts.paddingBytes ?? options.defaultPaddingBytes ?? 64;
    const capacityBytes = ringOpts.capacityBytes ?? options.defaultRingBytes;
    const maxQueueSize = ringOpts.maxQueueSize ?? options.defaultMaxQueueSize;
    const maxQueueBytes = ringOpts.maxQueueBytes ?? options.defaultMaxQueueBytes;

    let ringBuffer = ringOpts.buffer;
    if (!ringBuffer && capacityBytes !== undefined) {
      if (
        !Number.isInteger(capacityBytes) ||
        capacityBytes < 64 ||
        capacityBytes > 0x2000_0000 ||
        (capacityBytes & (capacityBytes - 1)) !== 0
      ) {
        // ax-allow: web-spec
        throw new RangeError(
          `SpscRingBuffer capacityBytes must be a power of 2 between 64 and 512 MiB, got ${String(capacityBytes)}`,
        );
      }
      const headerBytes = computeSpscHeaderBytes(paddingBytes);
      ringBuffer = new SharedArrayBuffer(headerBytes + capacityBytes);
    }

    const ring = new SpscRingBuffer({
      buffer: ringBuffer,
      capacityBytes,
      paddingBytes,
      maxQueueSize,
      maxQueueBytes,
      flushBatchSize: ringOpts.flushBatchSize,
    });

    const slotCount = ringOpts.slotCount ?? options.defaultSlotCount;
    let histogramBank: HistogramBank | undefined;
    let histogramBuffer: SharedArrayBuffer | undefined;
    if (slotCount !== undefined && slotCount > 0) {
      histogramBuffer = new SharedArrayBuffer(slotCount * HISTOGRAM_SLOT_BYTES);
      histogramBank = new HistogramBank({
        buffer: histogramBuffer,
        slotCount,
      });
    }

    supervisor.registerRing({
      type: 'register-ring',
      workerId,
      ringBuffer: ring.buffer,
      capacityBytes: ring.capacityBytes,
      paddingBytes: ring.paddingBytes,
      maxQueueSize: ring.maxQueueSize,
      maxQueueBytes: ring.maxQueueBytes,
      histogramBuffer,
      slotCount,
    });

    const channel: RegisteredWorkerChannel = {
      workerId,
      ring,
      histogramBank,
      unregister: () => {
        if (channels.delete(workerId)) {
          supervisor.unregisterRing(workerId);
        }
      },
    };

    channels.set(workerId, channel);
    return channel;
  };

  const aggregateSlot = (slotIndex: number): HistogramSlotData | undefined => {
    let buckets: Uint32Array | undefined;
    let count = 0;
    let sumMs = 0;
    let maxMs = 0;
    let reqBytes = 0;
    let resBytes = 0;

    for (const ch of channels.values()) {
      if (!ch.histogramBank || slotIndex >= ch.histogramBank.slotCount) continue;
      const slot = ch.histogramBank.readSlot(slotIndex);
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

  return {
    start,
    registerWorker,
    aggregateSlot,
    flush: async (timeoutMs = 2000) => {
      if (supervisor.status().degradedToInline) {
        const { processed, errors } = inlineDrainAll();
        let flushed = true;
        if (sinks.length > 0) {
          const results = await Promise.all(
            sinks.map((sink) =>
              sink.flush
                ? sink.flush(timeoutMs).then(() => true).catch((err: unknown) => {
                    errors.push(describeThrownRecord(err).message);
                    return false;
                  })
                : Promise.resolve(true),
            ),
          );
          flushed = results.every(Boolean);
        }
        return { flushed, processed, errors };
      }
      return supervisor.flush(timeoutMs);
    },
    shutdown: async (timeoutMs) => {
      if (supervisor.status().degradedToInline) {
        inlineDrainAll();
      }
      await supervisor.shutdown(timeoutMs);
      channels.clear();
    },
    stats: () => ({
      supervisor: supervisor.status(),
      registeredWorkers: channels.size,
      rings: [...channels.values()].map((ch) => ({
        workerId: ch.workerId,
        ...ch.ring.stats(),
      })),
    }),
  };
}
