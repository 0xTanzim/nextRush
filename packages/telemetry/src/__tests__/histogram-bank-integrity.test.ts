import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HISTOGRAM_BOUNDS_MS,
  HISTOGRAM_BUCKET_COUNT,
  HistogramBank,
  bucketIndexForMs,
  formatPrometheusText,
} from '../index';

function expectedBucketForCustom(durationMs: number, bounds: readonly number[]): number {
  const limit = Math.min(bounds.length, HISTOGRAM_BUCKET_COUNT) - 1;
  for (let i = 0; i < limit; i++) {
    if (durationMs <= bounds[i]!) return i;
  }
  return limit;
}

describe('HistogramBank bucket/count integrity and Prometheus invariants', () => {
  it('keeps bucket counts disjoint from total count when observations fall in buckets 0..22', () => {
    const bank = new HistogramBank({ slotCount: 1 });
    bank.record(0, 10, 0, 0);
    bank.record(0, 10, 0, 0);
    bank.record(0, 10, 0, 0);

    const slot = bank.readSlot(0);
    expect(slot.count).toBe(3);
    expect(slot.buckets[bucketIndexForMs(10)]).toBe(3);
    expect(slot.buckets[23]).toBe(0);
    const sumBuckets = slot.buckets.reduce((acc, v) => acc + v, 0);
    expect(sumBuckets).toBe(slot.count);

    const snap = bank.readSlotSnapshot(0);
    expect(snap).not.toBeNull();
    expect(snap!.count).toBe(3);
    expect(snap!.buckets[23]).toBe(0);
    expect(snap!.buckets.reduce((acc, v) => acc + v, 0)).toBe(snap!.count);
  });

  it('tracks both finite-bucket and +Inf-bucket observations without double-counting', () => {
    const bank = new HistogramBank({ slotCount: 1 });
    bank.record(0, 10, 0, 0);
    bank.record(0, 10, 0, 0);
    bank.record(0, 10, 0, 0);
    bank.record(0, 70000, 0, 0);
    bank.record(0, 80000, 0, 0);

    const slot = bank.readSlot(0);
    expect(slot.count).toBe(5);
    expect(slot.buckets[bucketIndexForMs(10)]).toBe(3);
    expect(slot.buckets[23]).toBe(2);
    expect(slot.buckets.reduce((acc, v) => acc + v, 0)).toBe(5);

    const snap = bank.readSlotSnapshot(0);
    expect(snap).not.toBeNull();
    expect(snap!.count).toBe(5);
    expect(snap!.buckets[23]).toBe(2);
    expect(snap!.buckets.reduce((acc, v) => acc + v, 0)).toBe(5);
  });

  it('satisfies bucket-sum === count and exact bucket distribution across arbitrary default-bound durations', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.double({ min: 0, max: 120_000, noNaN: true }),
            fc.constantFrom(-5, 0, 0.5, 1, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 1024, 16384, 24576, 30000, 60000, 60001, Number.NaN, Number.POSITIVE_INFINITY)
          ),
          { minLength: 1, maxLength: 80 }
        ),
        (durations) => {
          const bank = new HistogramBank({ slotCount: 2 });
          const expected = new Array<number>(HISTOGRAM_BUCKET_COUNT).fill(0);
          let expectedSum = 0;

          for (const d of durations) {
            bank.record(1, d, 0, 0);
            const safe = d >= 0 && Number.isFinite(d) ? d : 0;
            expected[bucketIndexForMs(safe)]! += 1;
            expectedSum += safe;
          }

          const slot = bank.readSlot(1);
          expect(slot.count).toBe(durations.length);
          expect(Array.from(slot.buckets)).toEqual(expected);
          expect(slot.buckets.reduce((a, b) => a + b, 0)).toBe(slot.count);
          expect(slot.sumMs).toBeCloseTo(expectedSum, 6);

          const snap = bank.readSlotSnapshot(1);
          expect(snap).not.toBeNull();
          expect(snap!.count).toBe(durations.length);
          expect(snap!.buckets).toEqual(expected);
          expect(snap!.buckets.reduce((a, b) => a + b, 0)).toBe(snap!.count);
          expect(snap!.sumMs).toBeCloseTo(expectedSum, 6);
        }
      ),
      { numRuns: 100, seed: 42 }
    );
  });

  it('satisfies bucket-sum === count for custom bucketBoundsMs shorter than 24 buckets', async () => {
    const bounds = [10, 50, 200, Number.POSITIVE_INFINITY] as const;
    await fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1000, noNaN: true }), { minLength: 1, maxLength: 50 }),
        (durations) => {
          const bank = new HistogramBank({ slotCount: 1, bucketBoundsMs: bounds });
          const expected = new Array<number>(HISTOGRAM_BUCKET_COUNT).fill(0);

          for (const d of durations) {
            bank.record(0, d, 0, 0);
            expected[expectedBucketForCustom(d, bounds)]! += 1;
          }

          const slot = bank.readSlot(0);
          expect(slot.count).toBe(durations.length);
          expect(Array.from(slot.buckets)).toEqual(expected);
          expect(slot.buckets.reduce((a, b) => a + b, 0)).toBe(slot.count);

          const snap = bank.readSlotSnapshot(0);
          expect(snap).not.toBeNull();
          expect(snap!.buckets).toEqual(expected);
          expect(snap!.buckets.reduce((a, b) => a + b, 0)).toBe(snap!.count);
        }
      ),
      { numRuns: 50, seed: 1337 }
    );
  });

  it('emits monotonic cumulative Prometheus buckets with le="+Inf" === _count and accurate _sum', async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 90_000, noNaN: true }), { minLength: 1, maxLength: 60 }),
        (durations) => {
          const bank = new HistogramBank({ slotCount: 1 });
          let expectedSum = 0;
          for (const d of durations) {
            bank.record(0, d, 0, 0);
            expectedSum += d;
          }
          const snap = bank.readSlotSnapshot(0)!;
          const text = formatPrometheusText({
            snapshot: {
              schemaVersion: '1.0',
              service: { name: 'svc', version: '1.0.0', environment: 'test', clockClamped: false },
              capturedAt: '2026-01-01T00:00:00.000Z',
              uptimeSeconds: 1,
              inFlight: 0,
              bucketBoundsMs: DEFAULT_HISTOGRAM_BOUNDS_MS,
              routes: [
                {
                  routeId: 1,
                  routePattern: '/test',
                  statusClass: '2xx',
                  tier: 'default',
                  count: snap.count,
                  sumMs: snap.sumMs,
                  maxMs: snap.maxMs,
                  reqBytes: 0,
                  resBytes: 0,
                  buckets: snap.buckets,
                },
              ],
              customMetrics: { counters: {}, gauges: {}, histograms: {} },
              selfTelemetry: {
                droppedSpans: 0,
                errorStormThrottled: 0,
                cardinalityOverflows: 0,
                activeSeries: 0,
                maxSeries: 100,
                activeRoutes: 1,
              },
            },
          });

          const bucketValues = [...text.matchAll(/nextrush_http_request_duration_ms_bucket\{[^}]*le="([^"]+)"\}\s+(\d+)/g)].map(
            (m) => ({ le: m[1]!, value: Number(m[2]!) })
          );
          expect(bucketValues.length).toBe(DEFAULT_HISTOGRAM_BOUNDS_MS.length);
          for (let i = 1; i < bucketValues.length; i++) {
            expect(bucketValues[i]!.value).toBeGreaterThanOrEqual(bucketValues[i - 1]!.value);
          }

          const infBucket = bucketValues[bucketValues.length - 1]!;
          expect(infBucket.le).toBe('+Inf');
          expect(infBucket.value).toBe(durations.length);

          const countMatch = /nextrush_http_request_duration_ms_count\{[^}]*\}\s+(\d+)/.exec(text);
          expect(Number(countMatch?.[1])).toBe(durations.length);

          const sumMatch = /nextrush_http_request_duration_ms_sum\{[^}]*\}\s+([\d.eE+-]+)/.exec(text);
          expect(Number(sumMatch?.[1])).toBeCloseTo(expectedSum, 6);
        }
      ),
      { numRuns: 50, seed: 2026 }
    );
  });

  it('saturates at uint32 max without wrapping u32[23] or erasing overflow-bucket counts', () => {
    const bank = new HistogramBank({ slotCount: 1 });
    const internal = bank as unknown as { u32: Uint32Array };
    internal.u32[0] = 0xffff_fff0;
    internal.u32[23] = 0xffff_fffe;

    bank.record(0, 100_000, 0, 0);
    bank.record(0, 10, 0, 0);
    bank.record(0, 100_000, 0, 0);

    const slot = bank.readSlot(0);
    expect(slot.count).toBe(0xffff_ffff);
    expect(slot.buckets[0]).toBe(0xffff_fff0);
    expect(slot.buckets[23]).toBe(0xffff_ffff - 0xffff_fff0);
    expect(slot.buckets.reduce((a, b) => a + b, 0)).toBe(slot.count);
  });
});
