import type { HistogramBank, HistogramSlotData } from '../core/histogram-bank';
import type { SpanExportRecord } from '../core/types';

const textDecoder = new TextDecoder();

export function decodeSpanRecord(payload: Uint8Array): SpanExportRecord | undefined {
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

export function aggregateHistogramSlot(
  items: Iterable<{ histogramBank?: HistogramBank }>,
  slotIndex: number,
): HistogramSlotData | undefined {
  let buckets: Uint32Array | undefined;
  let count = 0;
  let sumMs = 0;
  let maxMs = 0;
  let reqBytes = 0;
  let resBytes = 0;

  for (const item of items) {
    if (!item.histogramBank || slotIndex >= item.histogramBank.slotCount) continue;
    const slot = item.histogramBank.readSlot(slotIndex);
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
}
