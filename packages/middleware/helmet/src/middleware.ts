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

const SET_TRUSTED_HEADERS = Symbol.for('nr.th');
const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CTL_RE = /[\x00-\x08\x0a-\x1f\x7f]/;

type TrustedHeadersFn = (
  names: readonly string[],
  values: readonly string[],
  mask?: number,
  tpl?: Headers
) => void;

function hdrBit(field: string): number {
  return 1 << (((field.length * 7) ^ (field.charCodeAt(0) | 32)) & 31);
}

function isTrustedStaticBatch(names: readonly string[], values: readonly string[]): boolean {
  for (let i = 0; i < names.length; i++) {
    const n = names[i]!;
    const v = values[i]!;
    if (!TOKEN_RE.test(n) || CTL_RE.test(v)) return false;
    const low = n.toLowerCase();
    if (low === 'content-type' || low === 'content-length' || low === 'set-cookie') return false;
  }
  return true;
}

function buildHeadersTemplate(names: readonly string[], values: readonly string[]): Headers {
  const h = new Headers();
  for (let i = 0; i < names.length; i++) h.set(names[i]!, values[i]!);
  return h;
}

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
  let trustedMask = 0;
  for (let i = 0; i < headerCount; i++) {
    const name = staticHeaders[i]![0];
    staticNames[i] = name;
    staticValues[i] = staticHeaders[i]![1];
    trustedMask |= hdrBit(name);
  }

  const canBatch = headerCount > 0 && isTrustedStaticBatch(staticNames, staticValues);
  let cachedTpl: Headers | undefined;

  if (hidePoweredBy) {
    return ((ctx: HelmetContext, next?: () => Promise<void>): Promise<void> => {
      if (ctx.remove) {
        ctx.remove(HEADERS.X_POWERED_BY);
      }
      if (canBatch) {
        const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
          SET_TRUSTED_HEADERS
        ];
        if (batch !== undefined) {
          const tpl =
            (ctx as unknown as { runtime?: string }).runtime === 'bun'
              ? (cachedTpl ??= buildHeadersTemplate(staticNames, staticValues))
              : undefined;
          batch.call(ctx, staticNames, staticValues, trustedMask, tpl);
          return next ? next() : RESOLVED_PROMISE;
        }
      }
      for (let i = 0; i < headerCount; i++) {
        ctx.set(staticNames[i]!, staticValues[i]!);
      }
      return next ? next() : RESOLVED_PROMISE;
    }) as unknown as NexrushMiddleware;
  }

  return ((ctx: HelmetContext, next?: () => Promise<void>): Promise<void> => {
    if (canBatch) {
      const batch = (ctx as unknown as Record<symbol, TrustedHeadersFn | undefined>)[
        SET_TRUSTED_HEADERS
      ];
      if (batch !== undefined) {
        const tpl =
          (ctx as unknown as { runtime?: string }).runtime === 'bun'
            ? (cachedTpl ??= buildHeadersTemplate(staticNames, staticValues))
            : undefined;
        batch.call(ctx, staticNames, staticValues, trustedMask, tpl);
        return next ? next() : RESOLVED_PROMISE;
      }
    }
    for (let i = 0; i < headerCount; i++) {
      ctx.set(staticNames[i]!, staticValues[i]!);
    }
    return next ? next() : RESOLVED_PROMISE;
  }) as unknown as NexrushMiddleware;
}

export default helmet;
