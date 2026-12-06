import { HISTOGRAM_SLOT_BYTES, HistogramBank, type HistogramSlotData } from '../core/histogram-bank';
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

export function createSharedTelemetryHub(
  options: SharedTelemetryHubOptions = {},
): SharedTelemetryHub {
  const supervisor = new TelemetryWorkerSupervisor(options);
  const channels = new Map<number, RegisteredWorkerChannel>();
  let nextWorkerId = 1;

  const start = (): void => {
    supervisor.start();
  };

  const registerWorker = (
    explicitId?: number,
    ringOpts: SpscRingOptions & { readonly slotCount?: number } = {},
  ): RegisteredWorkerChannel => {
    const workerId = explicitId ?? nextWorkerId++;
    if (channels.has(workerId)) {
      throw new Error(`SharedTelemetryHub: workerId ${String(workerId)} is already registered`);
    }

    const paddingBytes = ringOpts.paddingBytes ?? options.defaultPaddingBytes ?? 64;
    const capacityBytes = ringOpts.capacityBytes ?? options.defaultRingBytes;
    const maxQueueSize = ringOpts.maxQueueSize ?? options.defaultMaxQueueSize;
    const maxQueueBytes = ringOpts.maxQueueBytes ?? options.defaultMaxQueueBytes;

    let ringBuffer = ringOpts.buffer;
    if (!ringBuffer && capacityBytes !== undefined) {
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
    flush: (timeoutMs) => supervisor.flush(timeoutMs),
    shutdown: async (timeoutMs) => {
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
