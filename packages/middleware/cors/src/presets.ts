import type { Middleware } from '@nextrush/types';
import { DEFAULT_MAX_AGE, DEFAULT_METHODS } from './constants.js';
import { CorsConfigError } from './errors.js';
import { cors } from './middleware.js';
import { securityWarning } from './security.js';
import type { CorsOptions, OriginValidator } from './types.js';

export function simpleCors(): Middleware {
  const proc = typeof process !== 'undefined' ? process : undefined;
  if (proc?.env.NODE_ENV === 'production') {
    securityWarning(
      'simpleCors() is not recommended for production. ' +
        'Consider using cors() with explicit origin configuration.'
    );
  }

  return cors({
    origin: '*',
    methods: DEFAULT_METHODS,
    credentials: false,
    blockNullOrigin: true,
  });
}

export function strictCors(
  origin: string | string[] | OriginValidator,
  options: Omit<CorsOptions, 'origin' | 'credentials'> = {}
): Middleware {
  if (!origin) {
    throw new CorsConfigError(
      'CORS_INVALID_CONFIG',
      '[@nextrush/cors] strictCors requires an explicit origin. ' +
        'Use cors() for custom configuration or simpleCors() for development.'
    );
  }

  if (origin === '*') {
    throw new CorsConfigError(
      'CORS_INVALID_CONFIG',
      '[@nextrush/cors] strictCors cannot use wildcard origin with credentials. ' +
        'Provide specific origin(s) or use simpleCors() for public APIs.'
    );
  }

  return cors({
    ...options,
    origin,
    credentials: true,
    blockNullOrigin: true,
    maxAge: options.maxAge ?? DEFAULT_MAX_AGE,
  });
}

/**
 * Development CORS preset with verbose logging.
 *
 * Ideal for local development - allows localhost and common dev ports.
 *
 * @param additionalOrigins - Additional origins to allow (besides localhost)
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * // Basic dev setup (allows localhost:8080-3999)
 * app.use(devCors());
 *
 * // With additional origins
 * app.use(devCors(['https://staging.example.com']));
 * ```
 */
export function devCors(additionalOrigins: string[] = []): Middleware {
  const isLocalhost = (origin: string): boolean => {
    try {
      const url = new URL(origin);
      return (
        url.hostname === 'localhost' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === '::1' ||
        url.hostname.endsWith('.localhost')
      );
    } catch {
      return false;
    }
  };

  const originValidator: OriginValidator = (origin) => {
    if (isLocalhost(origin)) {
      return true;
    }

    if (additionalOrigins.includes(origin)) {
      return true;
    }

    return false;
  };

  return cors({
    origin: originValidator,
    methods: DEFAULT_METHODS,
    credentials: true,
    privateNetworkAccess: true,
    blockNullOrigin: false, // Allow null in dev for file:// testing
    maxAge: 0, // No caching in dev
  });
}

/**
 * Internal/private API preset.
 *
 * Use for APIs that should only be accessed from specific internal domains.
 *
 * @param internalDomains - List of internal domain patterns
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * // Only allow internal microservices
 * app.use(internalCors([
 *   'https://service1.internal.example.com',
 *   'https://service2.internal.example.com'
 * ]));
 * ```
 */
export function internalCors(internalDomains: string[]): Middleware {
  if (!internalDomains.length) {
    throw new CorsConfigError(
      'CORS_INVALID_CONFIG',
      '[@nextrush/cors] internalCors requires at least one internal domain.'
    );
  }

  return cors({
    origin: internalDomains,
    methods: DEFAULT_METHODS,
    credentials: true,
    blockNullOrigin: true,
    maxAge: DEFAULT_MAX_AGE,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Correlation-Id',
      'X-Internal-Token',
    ],
    exposedHeaders: ['X-Request-Id', 'X-Correlation-Id'],
  });
}

/**
 * CDN/Static asset preset.
 *
 * Optimized for serving static assets with long cache times.
 *
 * @param origins - Allowed origins for asset requests
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * // Allow specific domains to fetch assets
 * app.use(staticAssetsCors(['https://example.com', 'https://cdn.example.com']));
 * ```
 */
export function staticAssetsCors(origins: string | string[] = '*'): Middleware {
  return cors({
    origin: origins,
    methods: ['GET', 'HEAD', 'OPTIONS'],
    credentials: false,
    maxAge: 86400 * 7,
    blockNullOrigin: false, // Allow embedded assets
    exposedHeaders: [
      'Content-Length',
      'Content-Type',
      'Content-Encoding',
      'ETag',
      'Last-Modified',
      'Cache-Control',
    ],
  });
}
