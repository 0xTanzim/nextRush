export const HISTOGRAM_BUCKET_COUNT = 24;
export const HISTOGRAM_SLOT_U32_STRIDE = 32;
export const HISTOGRAM_SLOT_BYTES = 128;

export const DEFAULT_HISTOGRAM_BOUNDS_MS: readonly number[] = [
  0.5, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 24576,
  30000, 60000, Number.POSITIVE_INFINITY,
];

export interface ExemplarRecord {
  readonly slotIndex: number;
  readonly traceId: string;
  readonly spanId: string;
  readonly valueMs: number;
  readonly timestampMs: number;
}

export interface HistogramSlotData {
  readonly buckets: Uint32Array;
  readonly count: number;
  readonly sumMs: number;
  readonly maxMs: number;
  readonly reqBytes: number;
  readonly resBytes: number;
}

export interface HistogramBankOptions {
  readonly slotCount: number;
  readonly maxExemplars?: number;
  readonly buffer?: ArrayBufferLike;
  readonly byteOffset?: number;
}

export function bucketIndexForMs(durationMs: number): number {
  if (!(durationMs > 0.5)) {
    return 0;
  }
  if (durationMs >= 60000) {
    return 23;
  }
  const scaled = Math.floor(durationMs * 2);
  if (scaled <= 1) return 0;
  if (scaled <= 2) return 1;
  if (scaled <= 4) return 2;
  if (scaled <= 8) return 3;
  const lz = Math.clz32(scaled);
  const msb = 31 - lz;
  if (msb < 3) return msb;
  if (msb === 3) return (scaled & 4) === 0 ? 4 : 5;
  if (msb === 4) return (scaled & 8) === 0 ? 6 : 7;
  if (msb === 5) return (scaled & 16) === 0 ? 8 : 9;
  if (msb === 6) return (scaled & 32) === 0 ? 10 : 11;
  if (msb <= 15) return msb + 5;
  if (scaled < 49152) return 20;
  if (scaled < 60000) return 21;
  return 22;
}

export class HistogramBank {
  readonly slotCount: number;
  readonly buffer: ArrayBufferLike;
  readonly byteOffset: number;
  readonly byteLength: number;

  private readonly u32: Uint32Array;
  private readonly f64: Float64Array;
  private readonly exemplars: (ExemplarRecord | undefined)[];
  private readonly maxExemplars: number;
  private exemplarCursor = 0;

  constructor(options: HistogramBankOptions) {
    const slotCount = Math.max(1, Math.floor(options.slotCount));
    this.slotCount = slotCount;
    this.byteLength = slotCount * HISTOGRAM_SLOT_BYTES;
    this.byteOffset = options.byteOffset ?? 0;

    if (options.buffer) {
      if (options.buffer.byteLength - this.byteOffset < this.byteLength) {
        throw new RangeError(
          `HistogramBank buffer too small: need ${String(this.byteLength)} bytes, got ${String(options.buffer.byteLength - this.byteOffset)}`,
        );
      }
      this.buffer = options.buffer;
    } else {
      this.buffer = new ArrayBuffer(this.byteLength);
    }

    this.u32 = new Uint32Array(this.buffer, this.byteOffset, slotCount * HISTOGRAM_SLOT_U32_STRIDE);
    this.f64 = new Float64Array(this.buffer, this.byteOffset, slotCount * (HISTOGRAM_SLOT_BYTES / 8));
    this.maxExemplars = Math.max(0, options.maxExemplars ?? 256);
    this.exemplars = this.maxExemplars > 0 ? new Array<ExemplarRecord | undefined>(this.maxExemplars) : [];
  }

  record(
    slotIndex: number,
    durationMs: number,
    reqBytes: number,
    resBytes: number,
    traceId?: string,
    spanId?: string,
    timestampMs?: number,
  ): void {
    if (slotIndex < 0 || slotIndex >= this.slotCount) {
      return;
    }
    const safeDuration = durationMs >= 0 && Number.isFinite(durationMs) ? durationMs : 0;
    const bucket = bucketIndexForMs(safeDuration);
    const u32Base = slotIndex * HISTOGRAM_SLOT_U32_STRIDE;

    this.u32[u32Base + bucket] = ((this.u32[u32Base + bucket] ?? 0) + 1) >>> 0;
    this.u32[u32Base + 23] =
      bucket === 23 ? (this.u32[u32Base + 23] ?? 0) : ((this.u32[u32Base + 23] ?? 0) + 1) >>> 0;

    const f64Base = slotIndex * 16 + 12;
    this.f64[f64Base] = (this.f64[f64Base] ?? 0) + safeDuration;
    if (safeDuration > (this.f64[f64Base + 1] ?? 0)) {
      this.f64[f64Base + 1] = safeDuration;
    }
    if (reqBytes > 0 && Number.isFinite(reqBytes)) {
      this.f64[f64Base + 2] = (this.f64[f64Base + 2] ?? 0) + reqBytes;
    }
    if (resBytes > 0 && Number.isFinite(resBytes)) {
      this.f64[f64Base + 3] = (this.f64[f64Base + 3] ?? 0) + resBytes;
    }

    if (this.maxExemplars > 0 && traceId && spanId) {
      this.exemplars[this.exemplarCursor] = {
        slotIndex,
        traceId,
        spanId,
        valueMs: safeDuration,
        timestampMs: timestampMs ?? Date.now(),
      };
      this.exemplarCursor = (this.exemplarCursor + 1) % this.maxExemplars;
    }
  }

  readSlot(slotIndex: number): HistogramSlotData {
    if (slotIndex < 0 || slotIndex >= this.slotCount) {
      return {
        buckets: new Uint32Array(HISTOGRAM_BUCKET_COUNT),
        count: 0,
        sumMs: 0,
        maxMs: 0,
        reqBytes: 0,
        resBytes: 0,
      };
    }
    const u32Base = slotIndex * HISTOGRAM_SLOT_U32_STRIDE;
    const buckets = this.u32.slice(u32Base, u32Base + HISTOGRAM_BUCKET_COUNT);
    const f64Base = slotIndex * 16 + 12;
    return {
      buckets,
      count: buckets[23] ?? 0,
      sumMs: this.f64[f64Base] ?? 0,
      maxMs: this.f64[f64Base + 1] ?? 0,
      reqBytes: this.f64[f64Base + 2] ?? 0,
      resBytes: this.f64[f64Base + 3] ?? 0,
    };
  }

  getExemplarsForSlot(slotIndex: number): ExemplarRecord[] {
    const out: ExemplarRecord[] = [];
    for (const ex of this.exemplars) {
      if (ex?.slotIndex === slotIndex) {
        out.push(ex);
      }
    }
    return out;
  }

  reset(): void {
    this.u32.fill(0);
    this.exemplars.fill(undefined);
    this.exemplarCursor = 0;
  }
}
