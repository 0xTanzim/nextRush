import type { TimeGetter } from './types';

export const DEFAULT_HEADER = 'X-Response-Time';

export const SERVER_TIMING_HEADER = 'Server-Timing';

export const DEFAULT_SUFFIX = 'ms';

export const DEFAULT_PRECISION = 2;

export const MAX_PRECISION = 6;

export const DEFAULT_STATE_KEY = 'responseTime';

export const DEFAULT_METRIC = 'total';

const perf = typeof globalThis.performance !== 'undefined' ? globalThis.performance : undefined;

export const defaultTimeGetter: TimeGetter = perf?.now ? () => perf.now() : () => Date.now();
