import { hdrBit, isHttpToken } from '@nextrush/http-codec/http';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { SET_TRUSTED_HEADERS } from '@nextrush/http-codec/symbols';
import type { Context, Middleware } from '@nextrush/types';
import { TelemetryError } from './errors';
import { describeThrownRecord } from './span-record';

export type TimeGetter = () => number;

export interface ResponseTimeOptions {
  readonly header?: string;
  readonly suffix?: string;
  readonly precision?: number;
  readonly stateKey?: string;
  readonly exposeHeader?: boolean;
  readonly now?: TimeGetter;
}

export interface ServerTimingOptions {
  readonly metric?: string;
  readonly description?: string;
  readonly precision?: number;
  readonly stateKey?: string;
  readonly exposeHeader?: boolean;
  readonly now?: TimeGetter;
}

const DEFAULT_HEADER = 'X-Response-Time';
const SERVER_TIMING_HEADER = 'Server-Timing';
const DEFAULT_SUFFIX = 'ms';
const DEFAULT_PRECISION = 2;
const MAX_PRECISION = 6;
const DEFAULT_STATE_KEY = 'responseTime';
const DEFAULT_METRIC = 'total';

const SAFE_SUFFIX_RE = /^[\w.%\- ]*$/;

const FRAC2: readonly string[] = Array.from({ length: 100 }, (_, i) =>
  i < 10 ? `.0${String(i)}` : `.${String(i)}`,
);

type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number,
) => void;

const perf = typeof globalThis.performance !== 'undefined' ? globalThis.performance : undefined;
export const defaultTimeGetter: TimeGetter = perf?.now ? () => perf.now() : () => Date.now();

function validateHeaderName(name: string): void {
  if (!isHttpToken(name)) {
    throw new TelemetryError(
      'TELEMETRY_INVALID_HEADER_NAME',
      `Invalid header name "${name}": must contain only HTTP token characters`,
      { status: 400 },
    );
  }
}

function validateSuffix(value: string): void {
  if (!SAFE_SUFFIX_RE.test(value)) {
    throw new TelemetryError(
      'TELEMETRY_INVALID_SUFFIX',
      `Invalid suffix "${value}": must contain only alphanumeric, '.', '-', '_', '%' or space characters`,
      { status: 400 },
    );
  }
}

function clampPrecision(value: number): number {
  return Math.min(Math.max(0, Math.floor(value)), MAX_PRECISION);
}

export function sanitizeTimingDescription(desc: string): string {
  let out = '';
  for (let i = 0; i < desc.length; i++) {
    const code = desc.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) continue;
    out += code === 0x22 ? '\\"' : desc.charAt(i);
  }
  return out;
}

export function sanitizeTimingMetricName(name: string): string {
  return name.replace(/[^\w!#$%&'*+.^`|~-]/g, '');
}

function isTrustedTimerBatch(header: string, suffix: string): boolean {
  if (suffix.trim() !== suffix) return false;
  const low = header.toLowerCase();
  return low !== 'content-type' && low !== 'content-length' && low !== 'set-cookie';
}

function roundDuration(duration: number, factor: number): number {
  return factor === 1 ? Math.round(duration) : Math.round(duration * factor) / factor;
}

export function formatTimingMs(rounded: number, precision: number): string {
  if (precision === 0) return String(rounded);
  if (precision === 2 && rounded >= 0 && rounded < 1_000_000) {
    const scaled = Math.round(rounded * 100);
    const whole = (scaled / 100) | 0;
    return `${String(whole)}${FRAC2[scaled - whole * 100] ?? '.00'}`;
  }
  return rounded.toFixed(precision);
}

function runTimed(
  ctx: Context,
  next: (() => Promise<void>) | undefined,
  start: number,
  record: (ctx: Context, start: number) => void,
): Promise<void> {
  let res: unknown;
  try {
    res = next ? next() : ctx.next();
  } catch (err) {
    record(ctx, start);
    return Promise.reject(err instanceof Error ? err : new Error(describeThrownRecord(err).message));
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
    },
  );
}

export function responseTime(options: ResponseTimeOptions = {}): Middleware {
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
    ? (ctx: Context, start: number): void => {
        const duration = Math.max(0, now() - start);
        const rounded = roundDuration(duration, factor);
        ctx.state[stateKey] = rounded;
        const formatted = `${formatTimingMs(rounded, safePrecision)}${suffix}`;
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
    : (ctx: Context, start: number): void => {
        ctx.state[stateKey] = roundDuration(Math.max(0, now() - start), factor);
      };

  return (ctx: Context, next?: () => Promise<void>): Promise<void> =>
    runTimed(ctx, next, now(), recordTiming);
}

const SERVER_TIMING_ACCUM_KEY = Symbol('nr.serverTiming');

export function appendServerTimingHeader(ctx: Context, entry: string): void {
  const rec = ctx as unknown as Record<symbol, string | undefined>;
  const existing = rec[SERVER_TIMING_ACCUM_KEY];
  const combined = existing ? `${existing}, ${entry}` : entry;
  rec[SERVER_TIMING_ACCUM_KEY] = combined;
  ctx.set(SERVER_TIMING_HEADER, combined);
}

export function serverTiming(options: ServerTimingOptions = {}): Middleware {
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
  const safeMetric = sanitizeTimingMetricName(metric) || DEFAULT_METRIC;
  const safeDescription = description ? sanitizeTimingDescription(description) : undefined;
  const descPart = safeDescription ? `;desc="${safeDescription}"` : '';

  const recordServerTiming = exposeHeader
    ? (ctx: Context, start: number): void => {
        const duration = Math.max(0, now() - start);
        const rounded = roundDuration(duration, factor);
        ctx.state[stateKey] = rounded;
        const newValue = `${safeMetric};dur=${formatTimingMs(rounded, safePrecision)}${descPart}`;
        appendServerTimingHeader(ctx, newValue);
      }
    : (ctx: Context, start: number): void => {
        ctx.state[stateKey] = roundDuration(Math.max(0, now() - start), factor);
      };

  return (ctx: Context, next?: () => Promise<void>): Promise<void> =>
    runTimed(ctx, next, now(), recordServerTiming);
}
