/**
 * @nextrush/rate-limit
 *
 * Production-grade rate limiting middleware with multiple algorithms.
 *
 * Features:
 * - 3 algorithms: Token Bucket (default), Sliding Window, Fixed Window
 * - Tiered rate limits (anonymous, authenticated, premium)
 * - Shared IP handling (proxies, corporate NAT)
 * - IETF-compliant headers
 * - CIDR notation for whitelist/blacklist
 * - Zero dependencies
 *
 * @example Simple usage
 * ```typescript
 * import { rateLimit } from '@nextrush/rate-limit';
 *
 * // Zero-config (100 req/min per IP)
 * app.use(rateLimit());
 *
 * // Custom limits
 * app.use(rateLimit({ max: 1000, window: '15m' }));
 * ```
 *
 * @example Algorithm choice
 * ```typescript
 * // Token bucket (allows bursts)
 * app.use(rateLimit({ algorithm: 'token-bucket', max: 100, window: '1m' }));
 *
 * // Sliding window (strict, accurate)
 * app.use(rateLimit({ algorithm: 'sliding-window', max: 100, window: '1m' }));
 *
 * // Fixed window (simple, lightweight)
 * app.use(rateLimit({ algorithm: 'fixed-window', max: 100, window: '1m' }));
 * ```
 *
 * @example Tiered limits
 * ```typescript
 * app.use(tieredRateLimit({
 *   tiers: {
 *     anonymous: { max: 60, window: '1m' },
 *     authenticated: { max: 1000, window: '1m' },
 *     premium: { max: 10000, window: '1m' }
 *   },
 *   tierResolver: (ctx) => ctx.state.user?.tier || 'anonymous'
 * }));
 * ```
 *
 * @example CIDR whitelist
 * ```typescript
 * app.use(rateLimit({
 *   whitelist: ['192.168.0.0/16', '10.0.0.0/8', '127.0.0.1'],
 * }));
 * ```
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Context, type Middleware, type Next } from '@nextrush/types';
import { getAlgorithm } from './algorithms';
import {
  CIDR_MAX_IPV4,
  DEFAULT_ALGORITHM,
  DEFAULT_BLACKLIST_MULTIPLIER,
  DEFAULT_CLEANUP_INTERVAL,
  DEFAULT_KEY_PREFIX,
  DEFAULT_MAX,
  DEFAULT_MESSAGE,
  DEFAULT_STATUS_CODE,
  DEFAULT_WINDOW,
  INFO_CACHE_MAX,
} from './constants';
import { createMemoryStore, MemoryStore } from './stores';
import type {
  RateLimitInfo,
  RateLimitMiddleware,
  RateLimitOptions,
  RateLimitStore,
  TieredRateLimitOptions,
} from './types';
import {
  defaultKeyGenerator,
  isIpInList,
  normalizeIp,
  parseCidr,
  parseWindow,
  setRateLimitHeaders,
} from './utils';
import { createRateLimitHeaderWriter } from './utils/headers';
import {
  expandIpv6,
  ipv4ToInt,
  isIpv4IntInCidr,
  isIpv6InCompiledCidr,
  isValidIpv4,
  isValidIpv6,
} from './utils/key-generator';
import { validateOptions, validateTieredOptions } from './validation';

export type {
  Algorithm,
  KeyGenerator,
  OnCloseHost,
  OnRateLimited,
  RateLimitAlgorithm,
  RateLimitHandler,
  RateLimitInfo,
  RateLimitMiddleware,
  RateLimitOptions,
  RateLimitStore,
  SkipFunction,
  StoreEntry,
  TierConfig,
  TieredRateLimitOptions,
  TierResolver,
} from './types';

export { algorithms, fixedWindow, getAlgorithm, slidingWindow, tokenBucket } from './algorithms';
export {
  CIDR_MAX_IPV4,
  CIDR_MAX_IPV6,
  CIDR_PATTERN,
  DEFAULT_ALGORITHM,
  DEFAULT_BLACKLIST_MULTIPLIER,
  DEFAULT_CLEANUP_INTERVAL,
  DEFAULT_KEY_PREFIX,
  DEFAULT_MAX,
  DEFAULT_MAX_ENTRIES,
  DEFAULT_MESSAGE,
  DEFAULT_STATUS_CODE,
  DEFAULT_WINDOW,
  DEFAULT_WINDOW_MS,
  INFO_CACHE_MAX,
  IPV4_MAPPED_PREFIX,
  IPV4_MAX_OCTET,
  IPV4_OCTET_COUNT,
  IPV6_PATTERN,
  LEGACY_HEADERS,
  PROXY_HEADERS,
  RETRY_AFTER_HEADER,
  STANDARD_HEADERS,
  TIME_UNITS,
  WINDOW_PATTERN,
} from './constants';
export { createMemoryStore, MemoryStore, type MemoryStoreOptions } from './stores';
export {
  LEGACY_HEADERS as LEGACY_RATE_LIMIT_HEADERS,
  setRateLimitHeaders,
  STANDARD_HEADERS as STANDARD_RATE_LIMIT_HEADERS,
} from './utils/headers';
export {
  defaultKeyGenerator,
  isIpInList,
  isValidIpv4,
  isValidIpv6,
  normalizeIp,
  parseCidr,
} from './utils/key-generator';
export { formatDuration, parseWindow } from './utils/parse-window';
export {
  isValidIpFormat,
  RateLimitValidationError,
  SAFE_DEFAULTS,
  validateOptions,
  validateTieredOptions,
} from './validation';

type CompiledCidr4 = { network: number; mask: number };
type CompiledCidr6 = { groups: number[]; prefix: number };
interface CompiledIpList {
  exact: Set<string>;
  cidr4: CompiledCidr4[];
  cidr6: CompiledCidr6[];
}

function compileIpList(entries: string[] | undefined): CompiledIpList | undefined {
  if (!entries || entries.length === 0) return undefined;
  const exact = new Set<string>();
  const cidr4: CompiledCidr4[] = [];
  const cidr6: CompiledCidr6[] = [];
  for (const entry of entries) {
    const cidr = parseCidr(entry);
    if (cidr) {
      if (isValidIpv4(cidr.ip)) {
        const mask = cidr.prefix === 0 ? 0 : (~0 << (CIDR_MAX_IPV4 - cidr.prefix)) >>> 0;
        cidr4.push({ network: (ipv4ToInt(cidr.ip) & mask) >>> 0, mask });
      } else if (isValidIpv6(cidr.ip)) {
        cidr6.push({ groups: expandIpv6(cidr.ip), prefix: cidr.prefix });
      }
    } else {
      exact.add(normalizeIp(entry));
    }
  }
  return { exact, cidr4, cidr6 };
}

function isNormalizedIpInCompiledList(normalized: string, list: CompiledIpList): boolean {
  if (list.exact.has(normalized)) return true;
  if (list.cidr4.length > 0 && isValidIpv4(normalized)) {
    const ipInt = ipv4ToInt(normalized);
    for (let i = 0; i < list.cidr4.length; i++) {
      const c = list.cidr4[i]!;
      if (isIpv4IntInCidr(ipInt, c.network, c.mask)) return true;
    }
  }
  if (list.cidr6.length > 0 && isValidIpv6(normalized)) {
    for (let i = 0; i < list.cidr6.length; i++) {
      const c = list.cidr6[i]!;
      if (isIpv6InCompiledCidr(normalized, c.groups, c.prefix)) return true;
    }
  }
  return false;
}

const DEFAULT_OPTIONS: Required<
  Pick<
    RateLimitOptions,
    | 'algorithm'
    | 'max'
    | 'window'
    | 'standardHeaders'
    | 'legacyHeaders'
    | 'includeRetryAfter'
    | 'message'
    | 'statusCode'
    | 'blacklistMultiplier'
    | 'draftIetfHeaders'
    | 'cleanupInterval'
    | 'disableCleanup'
  >
> = {
  algorithm: DEFAULT_ALGORITHM,
  max: DEFAULT_MAX,
  window: DEFAULT_WINDOW,
  standardHeaders: true,
  legacyHeaders: true,
  includeRetryAfter: true,
  message: DEFAULT_MESSAGE,
  statusCode: DEFAULT_STATUS_CODE,
  blacklistMultiplier: DEFAULT_BLACKLIST_MULTIPLIER,
  draftIetfHeaders: false,
  cleanupInterval: DEFAULT_CLEANUP_INTERVAL,
  disableCleanup: false,
};

/**
 * Create rate limit middleware
 *
 * @example Zero-config
 * ```typescript
 * app.use(rateLimit());
 * ```
 *
 * @example Custom config
 * ```typescript
 * app.use(rateLimit({
 *   algorithm: 'sliding-window',
 *   max: 1000,
 *   window: '15m',
 *   keyGenerator: (ctx) => ctx.get('X-API-Key') || ctx.ip
 * }));
 * ```
 *
 * @throws {RateLimitValidationError} If options are invalid
 */
export function rateLimit(options: RateLimitOptions = {}): RateLimitMiddleware {
  validateOptions(options);

  const config = { ...DEFAULT_OPTIONS, ...options };

  const windowMs = parseWindow(config.window);
  const algorithm = getAlgorithm(config.algorithm);
  const usingDefaultStore = config.store === undefined;
  const store =
    config.store ??
    createMemoryStore({
      cleanupInterval: config.cleanupInterval,
      disableCleanup: config.disableCleanup,
    });

  // N10 / F-07 wiring: when the caller passes `app` and did not supply their
  // own store, register the default MemoryStore's cleanup interval via
  // app.onClose so app.close() deterministically clears it (RFC-022 §7.3).
  // A caller-supplied store's lifecycle stays the caller's responsibility.
  if (options.app && usingDefaultStore) {
    options.app.onClose(() => store.shutdown?.());
  }

  const hasCustomKeyGen = config.keyGenerator !== undefined;
  const keyGenerator =
    config.keyGenerator ??
    ((ctx: Context) => defaultKeyGenerator(ctx));

  const defaultHandler = async (ctx: Context, info: RateLimitInfo): Promise<void> => {
    ctx.status = config.statusCode;
    ctx.json({
      error: config.message,
      retryAfter: info.resetIn,
    });
  };

  const handler = config.handler ?? defaultHandler;

  // RL-P2-03: Precompile whitelist/blacklist to O(1) Sets & integer bitmasks
  const compiledWhitelist = compileIpList(config.whitelist);
  const compiledBlacklist = compileIpList(config.blacklist);
  const hasIpLists = compiledWhitelist !== undefined || compiledBlacklist !== undefined;
  const blacklistedLimit = Math.floor(config.max * config.blacklistMultiplier);

  const writeHeaders = createRateLimitHeaderWriter({
    standardHeaders: config.standardHeaders,
    legacyHeaders: config.legacyHeaders,
    includeRetryAfter: config.includeRetryAfter,
    draftIetfHeaders: config.draftIetfHeaders,
    windowMs,
    defaultLimit: config.max,
  });

  const INFO_GEN_MAX = Math.max(1, INFO_CACHE_MAX >> 1);
  let currInfoCache = new Map<string, RateLimitInfo>();
  let prevInfoCache = new Map<string, RateLimitInfo>();

  const IP_CACHE_MAX = 1024;
  interface CachedIpMeta {
    key: string;
    whitelisted: boolean;
    effectiveLimit: number;
  }
  let currIpCache = new Map<string, CachedIpMeta>();
  let prevIpCache = new Map<string, CachedIpMeta>();

  function resolveIpMeta(rawIp: string): CachedIpMeta {
    let hit = currIpCache.get(rawIp) ?? prevIpCache.get(rawIp);
    if (hit !== undefined) return hit;

    const normalized = normalizeIp(rawIp);
    const whitelisted =
      compiledWhitelist !== undefined && isNormalizedIpInCompiledList(normalized, compiledWhitelist);
    const effectiveLimit =
      !whitelisted &&
      compiledBlacklist !== undefined &&
      isNormalizedIpInCompiledList(normalized, compiledBlacklist)
        ? blacklistedLimit
        : config.max;
    hit = {
      key: `${DEFAULT_KEY_PREFIX}${normalized}`,
      whitelisted,
      effectiveLimit,
    };
    if (currIpCache.size >= IP_CACHE_MAX) {
      prevIpCache = currIpCache;
      currIpCache = new Map<string, CachedIpMeta>();
    }
    currIpCache.set(rawIp, hit);
    return hit;
  }

  const syncCandidate = algorithm as {
    consumeSync?: (
      key: string,
      limit: number,
      windowMs: number,
      store: MemoryStore,
      burstLimit?: number
    ) => RateLimitInfo;
  };
  const syncConsume =
    store instanceof MemoryStore && typeof syncCandidate.consumeSync === 'function'
      ? syncCandidate.consumeSync.bind(algorithm)
      : undefined;

  function finishRateLimit(
    ctx: Context,
    key: string,
    info: RateLimitInfo,
    next?: Next
  ): Promise<void> {
    if (currInfoCache.size >= INFO_GEN_MAX) {
      prevInfoCache = currInfoCache;
      currInfoCache = new Map<string, RateLimitInfo>();
    }
    currInfoCache.set(key, info);

    writeHeaders(ctx, info.limit, info.remaining, info.resetTime, info.resetIn, info.allowed);

    if (!info.allowed) {
      if (config.onRateLimited) {
        return Promise.resolve(config.onRateLimited(ctx, info)).then(() => handler(ctx, info));
      }
      return Promise.resolve(handler(ctx, info));
    }

    return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
  }

  async function continueAsync(ctx: Context, next?: Next): Promise<void> {
    if (config.skip && (await config.skip(ctx))) {
      return next ? next() : ctx.next();
    }

    const rawIp = ctx.ip || '127.0.0.1';
    const meta = hasIpLists || !hasCustomKeyGen ? resolveIpMeta(rawIp) : undefined;

    if (meta?.whitelisted) {
      return next ? next() : ctx.next();
    }

    const key = hasCustomKeyGen ? await keyGenerator(ctx) : meta!.key;
    const effectiveLimit = meta !== undefined ? meta.effectiveLimit : config.max;

    const info = syncConsume
      ? syncConsume(key, effectiveLimit, windowMs, store as MemoryStore, config.burstLimit)
      : await algorithm.consume(key, effectiveLimit, windowMs, store, config.burstLimit);

    return finishRateLimit(ctx, key, info, next);
  }

  const middleware: Middleware = (ctx: Context, next?: Next): Promise<void> => {
    if (config.skip !== undefined || hasCustomKeyGen || syncConsume === undefined) {
      return continueAsync(ctx, next);
    }

    const meta = resolveIpMeta(ctx.ip || '127.0.0.1');
    if (meta.whitelisted) {
      return next ? next() : (ctx.next() ?? RESOLVED_PROMISE);
    }

    const info = syncConsume(
      meta.key,
      meta.effectiveLimit,
      windowMs,
      store as MemoryStore,
      config.burstLimit
    );
    return finishRateLimit(ctx, meta.key, info, next);
  };

  const rateLimitMiddleware = middleware as RateLimitMiddleware;

  rateLimitMiddleware.reset = async (targetKey: string): Promise<void> => {
    // RL-P1-04: Fixed-window stores entries under `${key}:${windowStart}`, not just `key`
    if (algorithm.name === 'fixed-window') {
      const now = Date.now();
      const windowStart = Math.floor(now / windowMs) * windowMs;
      await store.reset(`${targetKey}:${windowStart}`);
    }
    await store.reset(targetKey);
    currInfoCache.delete(targetKey);
    prevInfoCache.delete(targetKey);
  };

  rateLimitMiddleware.getInfo = async (key: string): Promise<RateLimitInfo | null> => {
    const cached = currInfoCache.get(key) ?? prevInfoCache.get(key);
    if (cached) return cached;

    if (algorithm.peek) {
      return algorithm.peek(key, config.max, windowMs, store);
    }
    return null;
  };

  rateLimitMiddleware.shutdown = async (): Promise<void> => {
    if (store.shutdown) {
      await store.shutdown();
    }
    currInfoCache.clear();
    prevInfoCache.clear();
    currIpCache.clear();
    prevIpCache.clear();
  };

  return rateLimitMiddleware;
}

/**
 * Create tiered rate limit middleware
 *
 * Different rate limits for different user tiers.
 *
 * @example
 * ```typescript
 * app.use(tieredRateLimit({
 *   tiers: {
 *     anonymous: { max: 60, window: '1m' },
 *     authenticated: { max: 1000, window: '1m' },
 *     premium: { max: 10000, window: '1m' }
 *   },
 *   tierResolver: (ctx) => ctx.state.user?.tier || 'anonymous'
 * }));
 * ```
 *
 * @throws {RateLimitValidationError} If options are invalid
 */
export function tieredRateLimit(options: TieredRateLimitOptions): RateLimitMiddleware {
  validateTieredOptions(options);

  const { tiers, tierResolver, defaultTier, ...baseOptions } = options;

  const tierNames = Object.keys(tiers);
  const firstTier = tierNames[0] as string;
  const fallbackTier: string = defaultTier ?? firstTier;

  const tierStores = new Map<string, RateLimitStore>();
  const tierAlgorithms = new Map<string, ReturnType<typeof getAlgorithm>>();
  const tierWindowMs = new Map<string, number>();

  for (const [name, config] of Object.entries(tiers)) {
    tierStores.set(
      name,
      baseOptions.store ??
        createMemoryStore({
          cleanupInterval: baseOptions.cleanupInterval ?? DEFAULT_CLEANUP_INTERVAL,
          disableCleanup: baseOptions.disableCleanup ?? false,
        })
    );
    tierAlgorithms.set(name, getAlgorithm(baseOptions.algorithm ?? DEFAULT_ALGORITHM));
    tierWindowMs.set(name, parseWindow(config.window));
  }

  const keyGenerator = baseOptions.keyGenerator ?? ((ctx: Context) => defaultKeyGenerator(ctx));

  const defaultHandler = async (ctx: Context, info: RateLimitInfo): Promise<void> => {
    ctx.status = baseOptions.statusCode ?? DEFAULT_STATUS_CODE;
    ctx.json({
      error: baseOptions.message ?? DEFAULT_MESSAGE,
      retryAfter: info.resetIn,
    });
  };

  const handler = baseOptions.handler ?? defaultHandler;

  const middleware: Middleware = async (ctx: Context) => {
    if (baseOptions.skip && (await baseOptions.skip(ctx))) {
      return ctx.next();
    }

    const clientIp = normalizeIp(ctx.ip || '127.0.0.1');

    if (baseOptions.whitelist && isIpInList(clientIp, baseOptions.whitelist)) {
      return ctx.next();
    }

    let tierName: string = await tierResolver(ctx);
    if (!tiers[tierName]) {
      tierName = fallbackTier;
    }

    const tierConfig = tiers[tierName];
    if (!tierConfig) {
      return ctx.next();
    }

    const store = tierStores.get(tierName);
    const algorithm = tierAlgorithms.get(tierName);
    const windowMs = tierWindowMs.get(tierName);

    if (!store || !algorithm || !windowMs) {
      return ctx.next();
    }

    const key = `${await keyGenerator(ctx)}:${tierName}`;

    let effectiveLimit = tierConfig.max;
    if (baseOptions.blacklist && isIpInList(clientIp, baseOptions.blacklist)) {
      effectiveLimit = Math.floor(tierConfig.max * (baseOptions.blacklistMultiplier ?? 0.5));
    }

    const info = await algorithm.consume(
      key,
      effectiveLimit,
      windowMs,
      store,
      tierConfig.burstLimit
    );

    setRateLimitHeaders(ctx, info, {
      standardHeaders: baseOptions.standardHeaders ?? true,
      legacyHeaders: baseOptions.legacyHeaders ?? true,
      includeRetryAfter: baseOptions.includeRetryAfter ?? true,
      draftIetfHeaders: baseOptions.draftIetfHeaders ?? false,
      windowMs,
    });

    if (!info.allowed) {
      if (baseOptions.onRateLimited) {
        await baseOptions.onRateLimited(ctx, info);
      }
      await handler(ctx, info);
      return;
    }

    return ctx.next();
  };

  const rateLimitMiddleware = middleware as RateLimitMiddleware;

  rateLimitMiddleware.reset = async (key: string): Promise<void> => {
    // RL-P1-05: Deduplicate stores - shared stores should only be called once
    const uniqueStores = new Set(tierStores.values());
    for (const store of uniqueStores) {
      await store.reset(key);
    }
  };

  rateLimitMiddleware.getInfo = async (): Promise<RateLimitInfo | null> => {
    return null;
  };

  rateLimitMiddleware.shutdown = async (): Promise<void> => {
    // RL-P1-05: Deduplicate stores - shared stores should only be shut down once
    const uniqueStores = new Set(tierStores.values());
    const shutdownPromises = [...uniqueStores]
      .filter((s) => typeof s.shutdown === 'function')
      .map((s) => s.shutdown!());
    await Promise.all(shutdownPromises);
  };

  return rateLimitMiddleware;
}

export default rateLimit;
