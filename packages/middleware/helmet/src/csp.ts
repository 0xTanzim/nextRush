/**
 * @nextrush/helmet - CSP Header Builder
 *
 * Build Content Security Policy headers with validation and sanitization.
 * Supports nonce generation, hash-based integrity, and security analysis.
 *
 * @packageDocumentation
 */

import { DEFAULT_CSP_DIRECTIVES, STRICT_CSP_DIRECTIVES } from './constants.js';
import { generateNonce } from './nonce.js';
import type {
    ContentSecurityPolicyDirectives,
    ContentSecurityPolicyOptions,
    CspSourceValue,
    CspWithNonceOptions,
} from './types.js';
import { analyzeCspSecurity, sanitizeCspValue } from './validation.js';

/**
 * Build a CSP header value from directives.
 *
 * @param directives - CSP directives object
 * @returns Formatted CSP header string
 *
 * @example
 * ```typescript
 * const csp = buildCspHeader({
 *   'default-src': ["'self'"],
 *   'script-src': ["'self'", 'cdn.example.com'],
 *   'upgrade-insecure-requests': true
 * });
 * // "default-src 'self'; script-src 'self' cdn.example.com; upgrade-insecure-requests"
 * ```
 */
export function buildCspHeader(directives: ContentSecurityPolicyDirectives): string {
  const parts: string[] = [];

  for (const [key, value] of Object.entries(directives)) {
    if (value === undefined || value === null) continue;

    if (typeof value === 'boolean') {
      if (value) {
        parts.push(sanitizeCspValue(key));
      }
      continue;
    }

    if (Array.isArray(value)) {
      if (value.length === 0) continue;

      const sanitizedValues = value.map((v) => sanitizeCspValue(String(v)));
      parts.push(`${sanitizeCspValue(key)} ${sanitizedValues.join(' ')}`);
      continue;
    }

    if (typeof value === 'string') {
      parts.push(`${sanitizeCspValue(key)} ${sanitizeCspValue(value)}`);
    }
  }

  return parts.join('; ');
}

/**
 * CSP header builder with fluent API.
 *
 * @example
 * ```typescript
 * const csp = new CspBuilder()
 *   .defaultSrc("'self'")
 *   .scriptSrc("'self'", 'cdn.example.com')
 *   .styleSrc("'self'", "'unsafe-inline'")
 *   .imgSrc("'self'", 'data:', 'https:')
 *   .upgradeInsecureRequests()
 *   .build();
 * ```
 */
export class CspBuilder {
  private directives: ContentSecurityPolicyDirectives = {};
  private _reportOnly = false;

  defaultSrc(...sources: CspSourceValue[]): this {
    this.directives['default-src'] = sources;
    return this;
  }

  scriptSrc(...sources: CspSourceValue[]): this {
    this.directives['script-src'] = sources;
    return this;
  }

  scriptSrcAttr(...sources: CspSourceValue[]): this {
    this.directives['script-src-attr'] = sources;
    return this;
  }

  scriptSrcElem(...sources: CspSourceValue[]): this {
    this.directives['script-src-elem'] = sources;
    return this;
  }

  styleSrc(...sources: CspSourceValue[]): this {
    this.directives['style-src'] = sources;
    return this;
  }

  styleSrcAttr(...sources: CspSourceValue[]): this {
    this.directives['style-src-attr'] = sources;
    return this;
  }

  styleSrcElem(...sources: CspSourceValue[]): this {
    this.directives['style-src-elem'] = sources;
    return this;
  }

  imgSrc(...sources: CspSourceValue[]): this {
    this.directives['img-src'] = sources;
    return this;
  }

  fontSrc(...sources: CspSourceValue[]): this {
    this.directives['font-src'] = sources;
    return this;
  }

  connectSrc(...sources: CspSourceValue[]): this {
    this.directives['connect-src'] = sources;
    return this;
  }

  mediaSrc(...sources: CspSourceValue[]): this {
    this.directives['media-src'] = sources;
    return this;
  }

  objectSrc(...sources: CspSourceValue[]): this {
    this.directives['object-src'] = sources;
    return this;
  }

  frameSrc(...sources: CspSourceValue[]): this {
    this.directives['frame-src'] = sources;
    return this;
  }

  childSrc(...sources: CspSourceValue[]): this {
    this.directives['child-src'] = sources;
    return this;
  }

  workerSrc(...sources: CspSourceValue[]): this {
    this.directives['worker-src'] = sources;
    return this;
  }

  frameAncestors(...sources: CspSourceValue[]): this {
    this.directives['frame-ancestors'] = sources;
    return this;
  }

  formAction(...sources: CspSourceValue[]): this {
    this.directives['form-action'] = sources;
    return this;
  }

  baseUri(...sources: CspSourceValue[]): this {
    this.directives['base-uri'] = sources;
    return this;
  }

  manifestSrc(...sources: CspSourceValue[]): this {
    this.directives['manifest-src'] = sources;
    return this;
  }

  blockAllMixedContent(): this {
    this.directives['block-all-mixed-content'] = true;
    return this;
  }

  upgradeInsecureRequests(): this {
    this.directives['upgrade-insecure-requests'] = true;
    return this;
  }

  sandbox(...restrictions: string[]): this {
    this.directives.sandbox = restrictions as ContentSecurityPolicyDirectives['sandbox'];
    return this;
  }

  reportUri(uri: string): this {
    this.directives['report-uri'] = uri;
    return this;
  }

  reportTo(endpoint: string): this {
    this.directives['report-to'] = endpoint;
    return this;
  }

  reportOnly(): this {
    this._reportOnly = true;
    return this;
  }

  directive(name: string, values: string[] | boolean): this {
    (this.directives as Record<string, unknown>)[name] = values;
    return this;
  }

  withDefaults(): this {
    this.directives = { ...DEFAULT_CSP_DIRECTIVES, ...this.directives };
    return this;
  }

  strict(): this {
    this.directives = { ...STRICT_CSP_DIRECTIVES, ...this.directives };
    return this;
  }

  getDirectives(): ContentSecurityPolicyDirectives {
    return { ...this.directives };
  }

  isReportOnly(): boolean {
    return this._reportOnly;
  }

  build(): string {
    return buildCspHeader(this.directives);
  }

  toOptions(): ContentSecurityPolicyOptions {
    return {
      directives: this.directives,
      reportOnly: this._reportOnly,
      useDefaults: false,
    };
  }
}

export function createCspBuilder(): CspBuilder {
  return new CspBuilder();
}

/**
 * Build CSP options with nonce support.
 *
 * @param options - CSP options with nonce configuration
 * @param requestNonce - Pre-generated nonce for this request (optional)
 * @returns Built CSP options and nonce value
 */
export function buildCspWithNonce(
  options: CspWithNonceOptions,
  requestNonce?: string
): { cspOptions: ContentSecurityPolicyOptions; nonce: string | null } {
  const { generateNonce: nonceConfig, nonceStateKey, ...cspOptions } = options;

  if (!nonceConfig) {
    return { cspOptions, nonce: null };
  }

  let nonce: string;
  if (requestNonce) {
    nonce = requestNonce;
  } else if (typeof nonceConfig === 'function') {
    const result = nonceConfig();
    nonce = typeof result === 'string' ? result : generateNonce();
  } else {
    nonce = generateNonce();
  }

  const directives = { ...(cspOptions.directives ?? {}) };
  const nonceValue: CspSourceValue = `'nonce-${nonce}'`;

  if (directives['script-src']) {
    directives['script-src'] = [...directives['script-src'], nonceValue];
  } else {
    directives['script-src'] = ["'self'", nonceValue];
  }

  if (directives['style-src']) {
    directives['style-src'] = [...directives['style-src'], nonceValue];
  }

  return {
    cspOptions: { ...cspOptions, directives },
    nonce,
  };
}

export function analyzeCsp(directives: ContentSecurityPolicyDirectives): string[] {
  return analyzeCspSecurity(directives as Record<string, unknown>);
}
