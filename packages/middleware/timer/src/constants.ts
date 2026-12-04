/**
 * @nextrush/timer - Constants
 *
 * Default values and constants for response timing middleware.
 *
 * @packageDocumentation
 */

import type { TimeGetter } from './types';

export const DEFAULT_HEADER = 'X-Response-Time';

export const SERVER_TIMING_HEADER = 'Server-Timing';

export const DEFAULT_SUFFIX = 'ms';

export const DEFAULT_PRECISION = 2;

/**
 * Maximum precision allowed (microsecond level).
 */
export const MAX_PRECISION = 6;

export const DEFAULT_STATE_KEY = 'responseTime';

export const DEFAULT_METRIC = 'total';

/**
 * Default high-resolution time getter.
 * Uses `performance.now()` when available, falls back to `Date.now()`.
 *
 * @returns Current time in milliseconds
 */
const perf = typeof globalThis.performance !== 'undefined' ? globalThis.performance : undefined;

export const defaultTimeGetter: TimeGetter = perf?.now ? () => perf.now() : () => Date.now();
