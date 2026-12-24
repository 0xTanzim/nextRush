import { StageEffects, type Context, type Middleware, type Next } from '@nextrush/types';
import { NextRushError, TooManyRequestsError, toErrorEnvelope } from '@nextrush/errors';
import { stampMiddlewareMeta, tagSecurityCapabilities, tagStageEffects } from '@nextrush/shared/executor';
import { getAlgorithm } from './algorithms';
import {
  CIDR_MAX_IPV4,
  DEFAULT_ALGORITHM,
  DEFAULT_BLACKLIST_MULTIPLIER,
  DEFAULT_CLEANUP_INTERVAL,
  DEFAULT_KEY_PREFIX,
  INVALID_IP_BUCKET,
  DEFAULT_MAX,
  DEFAULT_MESSAGE,
  DEFAULT_STATUS_CODE,
  DEFAULT_WINDOW,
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

interface CompiledCidr4 { network: number; mask: number }
interface CompiledCidr6 { groups: number[]; prefix: number }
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
      const normalized = normalizeIp(entry);
      if (normalized !== '') exact.add(normalized);
    }
  }
  return { exact, cidr4, cidr6 };
}

function isNormalizedIpInCompiledList(normalized: string, list: CompiledIpList): boolean {
  if (normalized === '') return false;
  if (list.exact.has(normalized)) return true;
  if (list.cidr4.length > 0 && isValidIpv4(normalized)) {
    const ipInt = ipv4ToInt(normalized);
    for (const c of list.cidr4) {
      if (isIpv4IntInCidr(ipInt, c.network, c.mask)) return true;
    }
  }
  if (list.cidr6.length > 0 && isValidIpv6(normalized)) {
    for (const c of list.cidr6) {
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

  // When the caller passes `app` without a custom store, register the default
  // MemoryStore's cleanup interval on app.onClose so app.close() clears it.
  if (options.app && usingDefaultStore) {
    options.app.onClose(() => store.shutdown?.());
  }

  const hasCustomKeyGen = config.keyGenerator !== undefined;
  const keyGenerator =
    config.keyGenerator ??
    ((ctx: Context) => defaultKeyGenerator(ctx));

  const defaultHandler = async (ctx: Context, info: RateLimitInfo): Promise<void> => {
    const status = config.statusCode;
    ctx.status = status;
    const err =
      status === 429
        ? new TooManyRequestsError(config.message, {
            code: 'RATE_LIMITED',
            retryable: true,
            retryAfter: info.resetIn,
            details: { retryAfter: info.resetIn },
          })
        : new NextRushError(config.message, {
            status,
            code: 'RATE_LIMITED',
            retryable: true,
            expose: true,
            details: { retryAfter: info.resetIn },
          });
    ctx.json(toErrorEnvelope(err));
  };

  const handler = config.handler ?? defaultHandler;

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

  const IP_CACHE_MAX = 1024;
  interface CachedIpMeta {
    key: string;
    whitelisted: boolean;
    effectiveLimit: number;
  }
  let currIpCache = new Map<string, CachedIpMeta>();
  let prevIpCache = new Map<string, CachedIpMeta>();
  let reducedLimits: Map<string, number> | undefined;

  function recordReducedLimit(key: string, limit: number): void {
    if (limit === config.max) return;
    if (reducedLimits === undefined) {
      reducedLimits = new Map<string, number>();
    } else if (reducedLimits.size >= IP_CACHE_MAX && !reducedLimits.has(key)) {
      const oldest = reducedLimits.keys().next().value;
      if (oldest !== undefined) reducedLimits.delete(oldest);
    }
    reducedLimits.set(key, limit);
  }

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
      key: `${DEFAULT_KEY_PREFIX}${normalized || INVALID_IP_BUCKET}`,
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
    info: RateLimitInfo,
    next?: Next
  ): Promise<void> {
    writeHeaders(ctx, info.limit, info.remaining, info.resetTime, info.resetIn, info.allowed);

    if (!info.allowed) {
      if (config.onRateLimited) {
        return Promise.resolve(config.onRateLimited(ctx, info)).then(() => handler(ctx, info));
      }
      return Promise.resolve(handler(ctx, info));
    }

    return next ? next() : ctx.next();
  }

  async function continueAsync(ctx: Context, next?: Next): Promise<void> {
    if (config.skip && (await config.skip(ctx))) {
      return next ? next() : ctx.next();
    }

    const rawIp = ctx.ip || '';
    const meta = hasIpLists || !hasCustomKeyGen ? resolveIpMeta(rawIp) : undefined;

    if (meta?.whitelisted) {
      return next ? next() : ctx.next();
    }

    const key = hasCustomKeyGen ? await keyGenerator(ctx) : meta!.key;
    const effectiveLimit = meta !== undefined ? meta.effectiveLimit : config.max;
    if (effectiveLimit !== config.max) recordReducedLimit(key, effectiveLimit);

    const info = syncConsume
      ? syncConsume(key, effectiveLimit, windowMs, store as MemoryStore, config.burstLimit)
      : await algorithm.consume(key, effectiveLimit, windowMs, store, config.burstLimit);

    return finishRateLimit(ctx, info, next);
  }

  const middleware: Middleware = (ctx: Context, next?: Next): Promise<void> => {
    if (config.skip !== undefined || hasCustomKeyGen || syncConsume === undefined) {
      return continueAsync(ctx, next);
    }

    const meta = resolveIpMeta(ctx.ip || '');
    if (meta.whitelisted) {
      return next ? next() : ctx.next();
    }

    if (meta.effectiveLimit !== config.max) recordReducedLimit(meta.key, meta.effectiveLimit);

    const info = syncConsume(
      meta.key,
      meta.effectiveLimit,
      windowMs,
      store as MemoryStore,
      config.burstLimit
    );
    return finishRateLimit(ctx, info, next);
  };

  const rateLimitMiddleware = middleware as RateLimitMiddleware;

  rateLimitMiddleware.reset = async (targetKey: string): Promise<void> => {
    reducedLimits?.delete(targetKey);
    // Fixed-window stores entries under `${key}:${windowStart}`, not just `key`.
    if (algorithm.name === 'fixed-window') {
      const now = Date.now();
      const windowStart = Math.floor(now / windowMs) * windowMs;
      await store.reset(`${targetKey}:${String(windowStart)}`);
    }
    await store.reset(targetKey);
  };

  rateLimitMiddleware.getInfo = async (key: string): Promise<RateLimitInfo | null> => {
    if (algorithm.peek) {
      return algorithm.peek(key, reducedLimits?.get(key) ?? config.max, windowMs, store);
    }
    return null;
  };

  rateLimitMiddleware.shutdown = async (): Promise<void> => {
    if (store.shutdown) {
      await store.shutdown();
    }
    currIpCache.clear();
    prevIpCache.clear();
  };

  stampMiddlewareMeta(rateLimitMiddleware, { name: 'rateLimit', category: 'security' });

  tagStageEffects(rateLimitMiddleware, StageEffects.RATE_LIMITS);
  return tagSecurityCapabilities(rateLimitMiddleware, ['rate-limit']);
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
  const tierNamesByLength = [...tierNames].sort((a, b) => b.length - a.length);
  const firstTier = tierNames[0]!;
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
    const status = baseOptions.statusCode ?? DEFAULT_STATUS_CODE;
    const message = baseOptions.message ?? DEFAULT_MESSAGE;
    ctx.status = status;
    const err =
      status === 429
        ? new TooManyRequestsError(message, {
            code: 'RATE_LIMITED',
            retryable: true,
            retryAfter: info.resetIn,
            details: { retryAfter: info.resetIn },
          })
        : new NextRushError(message, {
            status,
            code: 'RATE_LIMITED',
            retryable: true,
            expose: true,
            details: { retryAfter: info.resetIn },
          });
    ctx.json(toErrorEnvelope(err));
  };

  const handler = baseOptions.handler ?? defaultHandler;
  let reducedTierLimits: Map<string, number> | undefined;

  const middleware: Middleware = async (ctx: Context) => {
    if (baseOptions.skip && (await baseOptions.skip(ctx))) {
      return ctx.next();
    }

    const clientIp = normalizeIp(ctx.ip || '');

    if (baseOptions.whitelist && isIpInList(clientIp, baseOptions.whitelist)) {
      return ctx.next();
    }

    let tierName: string = await tierResolver(ctx);
    if (!Object.hasOwn(tiers, tierName)) {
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
      if (effectiveLimit !== tierConfig.max) {
        if (reducedTierLimits === undefined) {
          reducedTierLimits = new Map<string, number>();
        } else if (reducedTierLimits.size >= 1024 && !reducedTierLimits.has(key)) {
          const oldest = reducedTierLimits.keys().next().value;
          if (oldest !== undefined) reducedTierLimits.delete(oldest);
        }
        reducedTierLimits.set(key, effectiveLimit);
      }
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
    reducedTierLimits?.delete(key);
    const uniqueStores = new Set(tierStores.values());
    for (const store of uniqueStores) {
      await store.reset(key);
    }
  };

  rateLimitMiddleware.getInfo = async (key: string): Promise<RateLimitInfo | null> => {
    let matchedTier: string | undefined;
    for (const name of tierNamesByLength) {
      if (key.endsWith(`:${name}`)) {
        matchedTier = name;
        break;
      }
    }

    const tierName = matchedTier ?? fallbackTier;
    const lookupKey = matchedTier !== undefined ? key : `${key}:${fallbackTier}`;
    const tierConfig = tiers[tierName];
    const store = tierStores.get(tierName);
    const algorithm = tierAlgorithms.get(tierName);
    const windowMs = tierWindowMs.get(tierName);

    if (!tierConfig || !store || !algorithm || !windowMs || !algorithm.peek) {
      return null;
    }

    return algorithm.peek(
      lookupKey,
      reducedTierLimits?.get(lookupKey) ?? tierConfig.max,
      windowMs,
      store
    );
  };

  rateLimitMiddleware.shutdown = async (): Promise<void> => {
    const uniqueStores = new Set(tierStores.values());
    const shutdownPromises = [...uniqueStores]
      .filter((s) => typeof s.shutdown === 'function')
      .map((s) => s.shutdown!());
    await Promise.all(shutdownPromises);
  };

  if (baseOptions.app && baseOptions.store === undefined) {
    baseOptions.app.onClose(() => rateLimitMiddleware.shutdown());
  }

  stampMiddlewareMeta(rateLimitMiddleware, { name: 'tieredRateLimit', category: 'security' });

  tagStageEffects(rateLimitMiddleware, StageEffects.RATE_LIMITS);
  return tagSecurityCapabilities(rateLimitMiddleware, ['rate-limit']);
}

export default rateLimit;
