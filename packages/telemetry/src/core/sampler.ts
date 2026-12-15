import { isProductionEnvironment } from './errors';
import type { SamplingOptions, TenantTier, TraceContext } from './types';

export const DEFAULT_PROD_SAMPLING_RATIO = 0.01;
export const DEFAULT_DEV_SAMPLING_RATIO = 1.0;
export const DEFAULT_ERROR_SAMPLE_CAP_PER_SEC = 100;
export const DEFAULT_SLOW_REQUEST_THRESHOLD_MS = 500;

export type SamplingReason = 'head' | 'parent' | 'tier' | 'error' | 'slow' | 'throttled' | 'dropped';

export interface SamplingDecision {
  readonly sampled: boolean;
  readonly reason: SamplingReason;
}

export interface SamplerOptions extends SamplingOptions {
  readonly environment?: string;
  readonly nowMs?: () => number;
  readonly random?: () => number;
}

export interface Sampler {
  readonly ratio: number;
  readonly errorSampleCapPerSec: number;
  readonly slowRequestThresholdMs: number;
  readonly paused: boolean;
  readonly errorStormThrottled: number;
  shouldSampleHead(traceCtx: TraceContext, tier?: TenantTier): SamplingDecision;
  shouldPromoteTail(params: {
    readonly alreadySampled: boolean;
    readonly isError: boolean;
    readonly durationMs: number;
    readonly tier?: TenantTier;
  }): SamplingDecision;
  updateConfig(patch: {
    readonly ratio?: number;
    readonly slowRequestThresholdMs?: number;
    readonly paused?: boolean;
  }): void;
  reset(): void;
}

class TokenBucket {
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private tokens: number;
  private lastRefillMs: number;

  constructor(capPerSec: number, nowMs: number) {
    this.capacity = Math.max(0, capPerSec);
    this.refillPerMs = this.capacity / 1000;
    this.tokens = this.capacity;
    this.lastRefillMs = nowMs;
  }

  tryConsume(nowMs: number): boolean {
    if (this.capacity <= 0) return false;
    if (nowMs < this.lastRefillMs) {
      this.lastRefillMs = nowMs;
    }
    const elapsed = nowMs - this.lastRefillMs;
    if (elapsed > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
      this.lastRefillMs = nowMs;
    }
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  reset(nowMs: number): void {
    this.tokens = this.capacity;
    this.lastRefillMs = nowMs;
  }
}

const DECISION_HEAD: SamplingDecision = { sampled: true, reason: 'head' };
const DECISION_PARENT: SamplingDecision = { sampled: true, reason: 'parent' };
const DECISION_TIER: SamplingDecision = { sampled: true, reason: 'tier' };
const DECISION_ERROR: SamplingDecision = { sampled: true, reason: 'error' };
const DECISION_SLOW: SamplingDecision = { sampled: true, reason: 'slow' };
const DECISION_THROTTLED: SamplingDecision = { sampled: false, reason: 'throttled' };
const DECISION_DROPPED: SamplingDecision = { sampled: false, reason: 'dropped' };

function clampRatio(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

const MAX_52_BIT = 0x10000000000000;

export function traceIdRatioSample(traceId: string, ratio: number): boolean {
  if (ratio >= 1) return true;
  if (ratio <= 0) return false;
  if (traceId.length < 13) return false;
  const tailHex = traceId.slice(traceId.length - 13);
  const val = Number.parseInt(tailHex, 16);
  if (!Number.isFinite(val)) return false;
  return val < ratio * MAX_52_BIT;
}

export function createSampler(options: SamplerOptions = {}): Sampler {
  const isProd = isProductionEnvironment(options.environment);
  let ratio = clampRatio(options.ratio, isProd ? DEFAULT_PROD_SAMPLING_RATIO : DEFAULT_DEV_SAMPLING_RATIO);
  const alwaysSampleErrors = options.alwaysSampleErrors ?? true;
  const errorSampleCapPerSec = Math.max(
    0,
    Math.floor(options.errorSampleCapPerSec ?? DEFAULT_ERROR_SAMPLE_CAP_PER_SEC),
  );
  let slowRequestThresholdMs = Math.max(
    0,
    options.slowRequestThresholdMs ?? DEFAULT_SLOW_REQUEST_THRESHOLD_MS,
  );
  let paused = false;
  const alwaysTiers = new Set<TenantTier>(options.alwaysSampleTiers ?? []);
  const nowFn =
    options.nowMs ??
    (() =>
      typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function'
        ? globalThis.performance.now()
        : Date.now());
  const customRandomFn = options.random;

  const hasReservedTiers = alwaysTiers.size > 0;
  const tierSliceRatio = hasReservedTiers ? 0.2 : 0;
  const reservedPerTierCap =
    hasReservedTiers && errorSampleCapPerSec > 0
      ? Math.max(1, Math.floor((errorSampleCapPerSec * tierSliceRatio) / alwaysTiers.size))
      : 0;
  const sharedCap = Math.max(0, errorSampleCapPerSec - reservedPerTierCap * alwaysTiers.size);

  const sharedBucket = new TokenBucket(sharedCap, nowFn());
  const tierBuckets = new Map<TenantTier, TokenBucket>();
  for (const tier of alwaysTiers) {
    tierBuckets.set(tier, new TokenBucket(reservedPerTierCap, nowFn()));
  }

  let throttledCount = 0;

  return {
    get ratio(): number {
      return ratio;
    },
    errorSampleCapPerSec,
    get slowRequestThresholdMs(): number {
      return slowRequestThresholdMs;
    },
    get paused(): boolean {
      return paused;
    },
    get errorStormThrottled(): number {
      return throttledCount;
    },

    shouldSampleHead(traceCtx: TraceContext, tier?: TenantTier): SamplingDecision {
      if (paused) {
        return DECISION_DROPPED;
      }
      if (tier !== undefined && alwaysTiers.has(tier)) {
        return DECISION_TIER;
      }
      if (traceCtx.parentSpanId !== undefined) {
        return traceCtx.sampled ? DECISION_PARENT : DECISION_DROPPED;
      }
      if (ratio >= 1) {
        return DECISION_HEAD;
      }
      if (ratio <= 0) {
        return DECISION_DROPPED;
      }
      if (customRandomFn !== undefined) {
        let randomValue: number;
        try {
          randomValue = customRandomFn();
        } catch {
          return DECISION_DROPPED;
        }
        return randomValue < ratio ? DECISION_HEAD : DECISION_DROPPED;
      }
      const tid = traceCtx.traceId;
      if (typeof tid === 'string' && tid.length >= 13) {
        return traceIdRatioSample(tid, ratio) ? DECISION_HEAD : DECISION_DROPPED;
      }
      return Math.random() < ratio ? DECISION_HEAD : DECISION_DROPPED;
    },

    shouldPromoteTail(params): SamplingDecision {
      if (paused) {
        return DECISION_DROPPED;
      }
      if (params.alreadySampled) {
        return DECISION_HEAD;
      }
      if (params.tier !== undefined && alwaysTiers.has(params.tier)) {
        return DECISION_TIER;
      }
      if (params.isError && alwaysSampleErrors) {
        const now = nowFn();
        const tierBucket = params.tier !== undefined ? tierBuckets.get(params.tier) : undefined;
        if (tierBucket?.tryConsume(now)) {
          return DECISION_ERROR;
        }
        if (sharedBucket.tryConsume(now)) {
          return DECISION_ERROR;
        }
        throttledCount += 1;
        return DECISION_THROTTLED;
      }
      if (params.durationMs >= slowRequestThresholdMs) {
        return DECISION_SLOW;
      }
      return DECISION_DROPPED;
    },

    updateConfig(patch): void {
      if (patch.ratio !== undefined) {
        ratio = clampRatio(patch.ratio, ratio);
      }
      if (patch.slowRequestThresholdMs !== undefined && Number.isFinite(patch.slowRequestThresholdMs)) {
        slowRequestThresholdMs = Math.max(0, patch.slowRequestThresholdMs);
      }
      if (patch.paused !== undefined) {
        paused = patch.paused;
      }
    },

    reset(): void {
      const now = nowFn();
      sharedBucket.reset(now);
      for (const bucket of tierBuckets.values()) {
        bucket.reset(now);
      }
      throttledCount = 0;
    },
  };
}
