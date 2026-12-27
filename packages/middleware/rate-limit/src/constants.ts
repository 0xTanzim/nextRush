import type { RateLimitAlgorithm } from './types';

export const DEFAULT_ALGORITHM: RateLimitAlgorithm = 'token-bucket';

export const DEFAULT_MAX = 100;

export const DEFAULT_WINDOW = '1m';

export const DEFAULT_WINDOW_MS = 60_000;

export const DEFAULT_STATUS_CODE = 429;

export const DEFAULT_MESSAGE = 'Too many requests, please try again later.';

export const DEFAULT_BLACKLIST_MULTIPLIER = 0.5;

export const DEFAULT_CLEANUP_INTERVAL = 60_000;

export const DEFAULT_MAX_ENTRIES = 100_000;

export const EVICTION_SWEEP_LIMIT = 64;

export const INFO_CACHE_MAX = 10_000;

export const DEFAULT_KEY_PREFIX = 'rl:';

export const INVALID_IP_BUCKET = 'unknown';

export const PROXY_HEADERS = [
  'cf-connecting-ip',
  'x-real-ip',
  'x-forwarded-for',
  'x-client-ip',
  'true-client-ip',
  'x-cluster-client-ip',
  'forwarded-for',
  'forwarded',
] as const;

export const STANDARD_HEADERS = {
  LIMIT: 'RateLimit-Limit',
  REMAINING: 'RateLimit-Remaining',
  RESET: 'RateLimit-Reset',
  POLICY: 'RateLimit-Policy',
} as const;

export const LEGACY_HEADERS = {
  LIMIT: 'X-RateLimit-Limit',
  REMAINING: 'X-RateLimit-Remaining',
  RESET: 'X-RateLimit-Reset',
} as const;

export const RETRY_AFTER_HEADER = 'Retry-After';

export const TIME_UNITS: Record<string, number> = {
  s: 1_000,
  sec: 1_000,
  second: 1_000,
  seconds: 1_000,
  m: 60_000,
  min: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
} as const;

export const WINDOW_PATTERN =
  /^(\d+(?:\.\d+)?)\s*(s|sec|second|seconds|m|min|minute|minutes|h|hr|hour|hours|d|day|days)$/i;

export const IPV4_OCTET_COUNT = 4;

export const IPV4_MAX_OCTET = 255;

export const IPV4_MAPPED_PREFIX = '::ffff:';

export const IPV6_PATTERN =
  /^([0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}$|^::1$|^::$|^::ffff:\d+\.\d+\.\d+\.\d+$/;

export const CIDR_PATTERN = /^(.+)\/(\d{1,3})$/;

export const CIDR_MAX_IPV4 = 32;

export const CIDR_MAX_IPV6 = 128;
