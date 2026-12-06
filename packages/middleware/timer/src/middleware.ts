import { hdrBit, RESOLVED_PROMISE, SET_TRUSTED_HEADERS, type Middleware as NextrushMiddleware } from '@nextrush/types';

import {
  DEFAULT_HEADER,
  DEFAULT_METRIC,
  DEFAULT_PRECISION,
  DEFAULT_STATE_KEY,
  DEFAULT_SUFFIX,
  MAX_PRECISION,
  SERVER_TIMING_HEADER,
  defaultTimeGetter,
} from './constants';
import type {
  DetailedTimerOptions,
  ServerTimingOptions,
  TimerContext,
  TimerOptions,
  TimingResult,
} from './types';

const HTTP_TOKEN_RE = /^[!#$%&'*+.^_`|~\w-]+$/;

const SAFE_SUFFIX_RE = /^[\w.%\- ]*$/;

function validateHeaderName(name: string): void {
  if (!HTTP_TOKEN_RE.test(name)) {
    throw new Error(`Invalid header name "${name}": must contain only HTTP token characters`);
  }
}

function validateSuffix(value: string): void {
  if (!SAFE_SUFFIX_RE.test(value)) {
    throw new Error(
      `Invalid suffix "${value}": must contain only alphanumeric, '.', '-', '_', '%' or space characters`
    );
  }
}

function clampPrecision(value: number): number {
  return Math.min(Math.max(0, Math.floor(value)), MAX_PRECISION);
}

function sanitizeDescription(desc: string): string {
  return desc
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/"/g, '\\"');
}

function sanitizeMetricName(name: string): string {
  return name.replace(/[^\w!#$%&'*+.^`|~-]/g, '');
}

const FRAC2: readonly string[] = Array.from({ length: 100 }, (_, i) =>
  i < 10 ? `.0${i}` : `.${i}`
);
const SERVER_TIMING_LOWER = 'server-timing';

type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number
) => void;

function isTrustedTimerBatch(header: string, suffix: string): boolean {
  if (suffix.trim() !== suffix) return false;
  const low = header.toLowerCase();
  return low !== 'content-type' && low !== 'content-length' && low !== 'set-cookie';
}

function roundDuration(duration: number, factor: number): number {
  return factor === 1 ? Math.round(duration) : Math.round(duration * factor) / factor;
}

function formatRounded(rounded: number, precision: number): string {
  if (precision === 0) return String(rounded);
  if (precision === 2 && rounded >= 0 && rounded < 1_000_000) {
    const scaled = Math.round(rounded * 100);
    const whole = (scaled / 100) | 0;
    return `${whole}${FRAC2[scaled - whole * 100]!}`;
  }
  return rounded.toFixed(precision);
}

function runTimed(
  ctx: TimerContext,
  next: (() => Promise<void>) | undefined,
  start: number,
  record: (ctx: TimerContext, start: number) => void
): Promise<void> {
  let res: unknown;
  try {
    res = next ? next() : ctx.next();
  } catch (err) {
    record(ctx, start);
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
  if (res === RESOLVED_PROMISE || !(res instanceof Promise)) {
    record(ctx, start);
    return RESOLVED_PROMISE;
  }
  return res.then(
    () => {
      record(ctx, start);
    },
    (err: unknown) => {
      record(ctx, start);
      throw err;
    }
  );
}

export function timer(options: TimerOptions = {}): NextrushMiddleware {
  const {
    header = DEFAULT_HEADER,
    suffix = DEFAULT_SUFFIX,
    precision = DEFAULT_PRECISION,
    stateKey = DEFAULT_STATE_KEY,
    exposeHeader = false,
    now = defaultTimeGetter,
  } = options;

  validateHeaderName(header);
  validateSuffix(suffix);

  const safePrecision = clampPrecision(precision);
  const factor = 10 ** safePrecision;
  const canBatch = exposeHeader && isTrustedTimerBatch(header, suffix);
  const headerArr = canBatch ? ([header] as const) : undefined;
  const headerMask = canBatch ? hdrBit(header) : 0;

  const recordTiming = exposeHeader
    ? (ctx: TimerContext, start: number): void => {
        const duration = now() - start;
        const rounded = roundDuration(duration, factor);
        ctx.state[stateKey] = rounded;
        const formatted = `${formatRounded(rounded, safePrecision)}${suffix}`;
        if (headerArr !== undefined) {
          const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
            SET_TRUSTED_HEADERS
          ];
          if (batch !== undefined) {
            batch.call(ctx, headerArr, [formatted], headerMask);
            return;
          }
        }
        ctx.set(header, formatted);
      }
    : (ctx: TimerContext, start: number): void => {
        ctx.state[stateKey] = roundDuration(now() - start, factor);
      };

  return ((ctx: TimerContext, next?: () => Promise<void>): Promise<void> =>
    runTimed(ctx, next, now(), recordTiming)) as unknown as NextrushMiddleware;
}

export function detailedTimer(options: DetailedTimerOptions = {}): NextrushMiddleware {
  const {
    header = DEFAULT_HEADER,
    suffix = DEFAULT_SUFFIX,
    precision = DEFAULT_PRECISION,
    stateKey = DEFAULT_STATE_KEY,
    exposeHeader = false,
    now = defaultTimeGetter,
    detailed = false,
  } = options;

  validateHeaderName(header);
  validateSuffix(suffix);

  const safePrecision = clampPrecision(precision);
  const factor = 10 ** safePrecision;

  const recordDetailed = (ctx: TimerContext, start: number): void => {
    const end = now();
    const duration = end - start;
    const rounded = roundDuration(duration, factor);
    const formatted =
      detailed || exposeHeader ? `${formatRounded(rounded, safePrecision)}${suffix}` : '';

    if (detailed) {
      const result: TimingResult = {
        duration,
        formatted,
        start,
        end,
      };
      ctx.state[stateKey] = result;
    } else {
      ctx.state[stateKey] = rounded;
    }

    if (exposeHeader) {
      ctx.set(header, formatted);
    }
  };

  return ((ctx: TimerContext, next?: () => Promise<void>): Promise<void> =>
    runTimed(ctx, next, now(), recordDetailed)) as unknown as NextrushMiddleware;
}

export function responseTime(options: TimerOptions = {}): NextrushMiddleware {
  return timer(options);
}

export function serverTiming(options: ServerTimingOptions = {}): NextrushMiddleware {
  const {
    metric = DEFAULT_METRIC,
    description,
    precision = DEFAULT_PRECISION,
    stateKey = DEFAULT_STATE_KEY,
    exposeHeader = false,
    now = defaultTimeGetter,
  } = options;

  const safePrecision = clampPrecision(precision);
  const factor = 10 ** safePrecision;
  const safeMetric = sanitizeMetricName(metric);
  const safeDescription = description ? sanitizeDescription(description) : undefined;
  const descPart = safeDescription ? `;desc="${safeDescription}"` : '';

  const recordServerTiming = exposeHeader
    ? (ctx: TimerContext, start: number): void => {
        const duration = now() - start;
        const rounded = roundDuration(duration, factor);
        ctx.state[stateKey] = rounded;
        const newValue = `${safeMetric};dur=${formatRounded(rounded, safePrecision)}${descPart}`;
        const existing = ctx.get(SERVER_TIMING_LOWER);
        ctx.set(SERVER_TIMING_HEADER, existing ? `${existing}, ${newValue}` : newValue);
      }
    : (ctx: TimerContext, start: number): void => {
        ctx.state[stateKey] = roundDuration(now() - start, factor);
      };

  return ((ctx: TimerContext, next?: () => Promise<void>): Promise<void> =>
    runTimed(ctx, next, now(), recordServerTiming)) as unknown as NextrushMiddleware;
}
