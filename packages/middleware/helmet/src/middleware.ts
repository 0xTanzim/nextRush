/**
 * @nextrush/helmet - Core middleware implementation
 *
 * Enterprise-grade security headers middleware for NextRush v4.
 * Sets comprehensive HTTP security headers following OWASP recommendations.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware as NexrushMiddleware } from '@nextrush/types';

import { DEFAULT_CSP_DIRECTIVES, DEFAULT_HSTS_MAX_AGE, HEADERS } from './constants.js';
import { buildCspHeader } from './csp.js';
import { buildPermissionsPolicyHeader } from './permissions.js';
import type {
  ClearSiteDataValue,
  HelmetContext,
  HelmetOptions,
  StrictTransportSecurityOptions,
} from './types.js';
import { sanitizeHeaderValue, securityWarning, validateHstsOptions } from './validation.js';

function buildHstsHeader(options: StrictTransportSecurityOptions): string {
  const { maxAge = DEFAULT_HSTS_MAX_AGE, includeSubDomains = true, preload = false } = options;

  let value = `max-age=${Math.floor(maxAge)}`;
  if (includeSubDomains) value += '; includeSubDomains';
  if (preload) value += '; preload';

  return value;
}

function buildReportingEndpointsHeader(endpoints: Record<string, string>): string {
  return Object.entries(endpoints)
    .map(([name, url]) => {
      const sanitizedName = sanitizeHeaderValue(name);
      const sanitizedUrl = sanitizeHeaderValue(url);
      if (sanitizedUrl.includes('"')) {
        throw new Error(
          `[@nextrush/helmet] Security Error: Reporting endpoint URL contains quote characters.`
        );
      }
      return `${sanitizedName}="${sanitizedUrl}"`;
    })
    .join(', ');
}

function buildClearSiteDataHeader(values: ClearSiteDataValue[]): string {
  return values.map((v) => sanitizeHeaderValue(v)).join(', ');
}

/**
 * Create Helmet middleware with comprehensive security headers.
 *
 * @param options - Helmet configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { helmet } from '@nextrush/helmet';
 *
 * const app = createApp();
 *
 * // Use default settings
 * app.use(helmet());
 *
 * // Custom configuration
 * app.use(helmet({
 *   contentSecurityPolicy: {
 *     directives: {
 *       'script-src': ["'self'", 'cdn.example.com'],
 *     },
 *   },
 *   hsts: {
 *     maxAge: 31536000,
 *     includeSubDomains: true,
 *     preload: true,
 *   },
 * }));
 * ```
 */
let cachedDefaultCspHeader: string | undefined;

export function helmet(options: HelmetOptions = {}): NexrushMiddleware {
  const {
    contentSecurityPolicy = { useDefaults: true },
    crossOriginEmbedderPolicy = 'require-corp',
    crossOriginOpenerPolicy = 'same-origin',
    crossOriginResourcePolicy = 'same-origin',
    dnsPrefetchControl = 'off',
    hsts = { maxAge: DEFAULT_HSTS_MAX_AGE, includeSubDomains: true },
    noSniff = true,
    originAgentCluster = true,
    permissionsPolicy,
    referrerPolicy = 'no-referrer',
    xssFilter = false,
    ieNoOpen = true,
    permittedCrossDomainPolicies = 'none',
    clearSiteData,
    reportingEndpoints,
    hidePoweredBy = true,
  } = options;

  if (hsts !== false) {
    const hstsValidation = validateHstsOptions(hsts);
    if (!hstsValidation.valid) {
      for (const error of hstsValidation.errors) {
        throw new Error(`[@nextrush/helmet] HSTS Error: ${error}`);
      }
    }
    for (const warning of hstsValidation.warnings) {
      securityWarning(warning);
    }
  }

  // WHY: Pre-compile every security header pair once at middleware creation time so
  // request dispatch runs synchronously with 0 header rebuilds, 0 object spreads, and 0 async frames.
  const staticHeaders: [string, string][] = [];
  let deferredConfigError: Error | undefined;

  if (contentSecurityPolicy !== false) {
    const { directives, reportOnly = false, useDefaults = true } = contentSecurityPolicy;
    let headerValue: string;
    if (useDefaults && (directives === undefined || Object.keys(directives).length === 0)) {
      headerValue = cachedDefaultCspHeader ??= buildCspHeader(DEFAULT_CSP_DIRECTIVES);
    } else {
      const finalDirectives = useDefaults
        ? { ...DEFAULT_CSP_DIRECTIVES, ...(directives ?? {}) }
        : (directives ?? {});
      headerValue = buildCspHeader(finalDirectives);
    }
    if (headerValue) {
      staticHeaders.push([reportOnly ? HEADERS.CSP_REPORT_ONLY : HEADERS.CSP, headerValue]);
    }
  }

  if (crossOriginEmbedderPolicy !== false) {
    staticHeaders.push([HEADERS.COEP, crossOriginEmbedderPolicy]);
  }
  if (crossOriginOpenerPolicy !== false) {
    staticHeaders.push([HEADERS.COOP, crossOriginOpenerPolicy]);
  }
  if (crossOriginResourcePolicy !== false) {
    staticHeaders.push([HEADERS.CORP, crossOriginResourcePolicy]);
  }
  if (dnsPrefetchControl !== false) {
    staticHeaders.push([HEADERS.X_DNS_PREFETCH_CONTROL, dnsPrefetchControl]);
  }
  if (hsts !== false) {
    staticHeaders.push([HEADERS.HSTS, buildHstsHeader(hsts)]);
  }
  if (noSniff) {
    staticHeaders.push([HEADERS.X_CONTENT_TYPE_OPTIONS, 'nosniff']);
  }
  if (originAgentCluster) {
    staticHeaders.push([HEADERS.ORIGIN_AGENT_CLUSTER, '?1']);
  }
  if (permissionsPolicy) {
    const headerValue = buildPermissionsPolicyHeader(permissionsPolicy);
    if (headerValue) {
      staticHeaders.push([HEADERS.PERMISSIONS_POLICY, headerValue]);
    }
  }
  if (referrerPolicy !== false) {
    const value = Array.isArray(referrerPolicy) ? referrerPolicy.join(', ') : referrerPolicy;
    staticHeaders.push([HEADERS.REFERRER_POLICY, value]);
  }
  if ('xssFilter' in options && options.xssFilter === false) {
  } else if (xssFilter === true) {
    staticHeaders.push([HEADERS.X_XSS_PROTECTION, '1; mode=block']);
  } else {
    staticHeaders.push([HEADERS.X_XSS_PROTECTION, '0']);
  }
  if (ieNoOpen) {
    staticHeaders.push([HEADERS.X_DOWNLOAD_OPTIONS, 'noopen']);
  }
  if (permittedCrossDomainPolicies !== false) {
    staticHeaders.push([HEADERS.X_PERMITTED_CROSS_DOMAIN_POLICIES, permittedCrossDomainPolicies]);
  }
  if (clearSiteData && clearSiteData.length > 0) {
    staticHeaders.push([HEADERS.CLEAR_SITE_DATA, buildClearSiteDataHeader(clearSiteData)]);
  }
  if (reportingEndpoints) {
    try {
      staticHeaders.push([
        HEADERS.REPORTING_ENDPOINTS,
        buildReportingEndpointsHeader(reportingEndpoints),
      ]);
    } catch (err) {
      deferredConfigError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (deferredConfigError !== undefined) {
    const err = deferredConfigError;
    return (() => Promise.reject(err)) as unknown as NexrushMiddleware;
  }

  const headerCount = staticHeaders.length;
  const staticNames = new Array<string>(headerCount);
  const staticValues = new Array<string>(headerCount);
  for (let i = 0; i < headerCount; i++) {
    staticNames[i] = staticHeaders[i]![0];
    staticValues[i] = staticHeaders[i]![1];
  }

  if (hidePoweredBy) {
    return ((ctx: HelmetContext, next?: () => Promise<void>): Promise<void> => {
      if (ctx.remove) {
        ctx.remove(HEADERS.X_POWERED_BY);
      }
      for (let i = 0; i < headerCount; i++) {
        ctx.set(staticNames[i]!, staticValues[i]!);
      }
      return next ? next() : RESOLVED_PROMISE;
    }) as unknown as NexrushMiddleware;
  }

  return ((ctx: HelmetContext, next?: () => Promise<void>): Promise<void> => {
    for (let i = 0; i < headerCount; i++) {
      ctx.set(staticNames[i]!, staticValues[i]!);
    }
    return next ? next() : RESOLVED_PROMISE;
  }) as unknown as NexrushMiddleware;
}

export default helmet;
