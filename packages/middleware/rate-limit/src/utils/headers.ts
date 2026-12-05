import type { Context } from '@nextrush/types';
import type { RateLimitInfo } from '../types';

/**
 * Standard RateLimit header names (IETF draft)
 * @see https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/
 */
export const STANDARD_HEADERS = {
  LIMIT: 'RateLimit-Limit',
  REMAINING: 'RateLimit-Remaining',
  RESET: 'RateLimit-Reset',
  POLICY: 'RateLimit-Policy',
} as const;

/**
 * Legacy X-RateLimit header names (widely used)
 */
export const LEGACY_HEADERS = {
  LIMIT: 'X-RateLimit-Limit',
  REMAINING: 'X-RateLimit-Remaining',
  RESET: 'X-RateLimit-Reset',
} as const;

const INT_STR_CACHE: readonly string[] = Array.from({ length: 4096 }, (_, i) => String(i));

const SET_TRUSTED_HEADERS = Symbol.for('nr.th');
type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number
) => void;

function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}

export function fastIntStr(n: number): string {
  const v = n <= 0 ? 0 : n;
  return v < 4096 ? INT_STR_CACHE[v]! : String(v);
}

let lastEpochSec = -1;
let lastEpochSecStr = '';

function fastEpochStr(sec: number): string {
  if (sec === lastEpochSec) return lastEpochSecStr;
  lastEpochSec = sec;
  return (lastEpochSecStr = String(sec));
}

export type RateLimitHeaderWriter = (
  ctx: Context,
  limit: number,
  remaining: number,
  resetTime: number,
  resetIn: number,
  allowed: boolean
) => void;

/** @internal Precompiled string-only header writer avoiding Number->String fallback in Context.set(). */
export function createRateLimitHeaderWriter(options: {
  standardHeaders: boolean;
  legacyHeaders: boolean;
  includeRetryAfter: boolean;
  draftIetfHeaders: boolean;
  windowMs: number;
  defaultLimit: number;
}): RateLimitHeaderWriter {
  const { standardHeaders, legacyHeaders, includeRetryAfter, draftIetfHeaders, windowMs, defaultLimit } =
    options;
  const windowSec = Math.ceil(windowMs / 1000);
  const defaultLimitStr = fastIntStr(defaultLimit);
  const defaultPolicyStr = `${defaultLimitStr};w=${windowSec}`;

  const batchNames: string[] = [];
  if (legacyHeaders) {
    batchNames.push(LEGACY_HEADERS.LIMIT, LEGACY_HEADERS.REMAINING, LEGACY_HEADERS.RESET);
  }
  if (standardHeaders) {
    batchNames.push(STANDARD_HEADERS.LIMIT, STANDARD_HEADERS.REMAINING, STANDARD_HEADERS.RESET);
  }
  if (draftIetfHeaders) {
    batchNames.push(STANDARD_HEADERS.POLICY);
  }
  let batchMask = 0;
  for (let i = 0; i < batchNames.length; i++) {
    batchMask |= hdrBit(batchNames[i]!);
  }

  return (
    ctx: Context,
    limit: number,
    remaining: number,
    resetTime: number,
    resetIn: number,
    allowed: boolean
  ): void => {
    const limitStr = limit === defaultLimit ? defaultLimitStr : fastIntStr(limit);
    const remStr = fastIntStr(remaining);
    const batch =
      batchNames.length > 0
        ? (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[SET_TRUSTED_HEADERS]
        : undefined;

    if (batch !== undefined) {
      const values: string[] = [];
      if (legacyHeaders) {
        values.push(limitStr, remStr, fastEpochStr(resetTime));
      }
      if (standardHeaders) {
        values.push(limitStr, remStr, fastIntStr(resetIn));
      }
      if (draftIetfHeaders) {
        values.push(limit === defaultLimit ? defaultPolicyStr : `${limitStr};w=${windowSec}`);
      }
      batch.call(ctx, batchNames, values, batchMask);
    } else {
      if (legacyHeaders) {
        ctx.set(LEGACY_HEADERS.LIMIT, limitStr);
        ctx.set(LEGACY_HEADERS.REMAINING, remStr);
        ctx.set(LEGACY_HEADERS.RESET, fastEpochStr(resetTime));
      }

      if (standardHeaders) {
        ctx.set(STANDARD_HEADERS.LIMIT, limitStr);
        ctx.set(STANDARD_HEADERS.REMAINING, remStr);
        ctx.set(STANDARD_HEADERS.RESET, fastIntStr(resetIn));
      }

      if (draftIetfHeaders) {
        ctx.set(
          STANDARD_HEADERS.POLICY,
          limit === defaultLimit ? defaultPolicyStr : `${limitStr};w=${windowSec}`
        );
      }
    }

    if (includeRetryAfter && !allowed) {
      ctx.set('Retry-After', fastIntStr(Math.ceil(resetIn)));
    }
  };
}

/**
 * Set rate limit headers on response
 */
export function setRateLimitHeaders(
  ctx: Context,
  info: RateLimitInfo,
  options: {
    standardHeaders?: boolean;
    legacyHeaders?: boolean;
    includeRetryAfter?: boolean;
    draftIetfHeaders?: boolean;
    windowMs?: number;
  } = {}
): void {
  const {
    standardHeaders = true,
    legacyHeaders = true,
    includeRetryAfter = true,
    draftIetfHeaders = false,
    windowMs = 60_000,
  } = options;

  const limitStr = fastIntStr(info.limit);
  const remStr = fastIntStr(info.remaining);
  const resetInVal = Math.ceil(info.resetIn);

  if (legacyHeaders) {
    ctx.set(LEGACY_HEADERS.LIMIT, limitStr);
    ctx.set(LEGACY_HEADERS.REMAINING, remStr);
    ctx.set(LEGACY_HEADERS.RESET, fastEpochStr(info.resetTime));
  }

  if (standardHeaders) {
    ctx.set(STANDARD_HEADERS.LIMIT, limitStr);
    ctx.set(STANDARD_HEADERS.REMAINING, remStr);
    ctx.set(STANDARD_HEADERS.RESET, fastIntStr(info.resetIn));
  }

  if (draftIetfHeaders) {
    const windowSec = Math.ceil(windowMs / 1000);
    ctx.set(STANDARD_HEADERS.POLICY, `${limitStr};w=${windowSec}`);
  }

  if (includeRetryAfter && !info.allowed) {
    ctx.set('Retry-After', fastIntStr(resetInVal));
  }
}
