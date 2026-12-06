import type { ContentSecurityPolicyDirectives, CspDirectiveName } from './types.js';

export const HEADERS = {
  CSP: 'Content-Security-Policy',
  CSP_REPORT_ONLY: 'Content-Security-Policy-Report-Only',
  COEP: 'Cross-Origin-Embedder-Policy',
  COOP: 'Cross-Origin-Opener-Policy',
  CORP: 'Cross-Origin-Resource-Policy',
  HSTS: 'Strict-Transport-Security',
  X_FRAME_OPTIONS: 'X-Frame-Options',
  X_CONTENT_TYPE_OPTIONS: 'X-Content-Type-Options',
  X_DNS_PREFETCH_CONTROL: 'X-DNS-Prefetch-Control',
  X_DOWNLOAD_OPTIONS: 'X-Download-Options',
  X_XSS_PROTECTION: 'X-XSS-Protection',
  X_PERMITTED_CROSS_DOMAIN_POLICIES: 'X-Permitted-Cross-Domain-Policies',
  REFERRER_POLICY: 'Referrer-Policy',
  PERMISSIONS_POLICY: 'Permissions-Policy',
  ORIGIN_AGENT_CLUSTER: 'Origin-Agent-Cluster',
  CLEAR_SITE_DATA: 'Clear-Site-Data',
  REPORTING_ENDPOINTS: 'Reporting-Endpoints',
  X_POWERED_BY: 'X-Powered-By',
} as const;

export const DEFAULT_HSTS_MAX_AGE = 15552000;

export const RECOMMENDED_HSTS_MAX_AGE = 31536000;

export const MIN_HSTS_PRELOAD_MAX_AGE = 31536000;

export const DEFAULT_CSP_DIRECTIVES: ContentSecurityPolicyDirectives = {
  'default-src': ["'self'"],
  'base-uri': ["'self'"],
  'font-src': ["'self'", 'https:', 'data:'],
  'form-action': ["'self'"],
  'frame-ancestors': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'object-src': ["'none'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'", 'https:', "'unsafe-inline'"],
  'upgrade-insecure-requests': true,
};

export const STRICT_CSP_DIRECTIVES: ContentSecurityPolicyDirectives = {
  'default-src': ["'none'"],
  'base-uri': ["'self'"],
  'font-src': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'img-src': ["'self'"],
  'object-src': ["'none'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'"],
  'connect-src': ["'self'"],
  'upgrade-insecure-requests': true,
  'block-all-mixed-content': true,
};

export const VALID_CSP_DIRECTIVES: readonly CspDirectiveName[] = [
  'default-src',
  'script-src',
  'script-src-attr',
  'script-src-elem',
  'style-src',
  'style-src-attr',
  'style-src-elem',
  'img-src',
  'font-src',
  'connect-src',
  'media-src',
  'object-src',
  'frame-src',
  'child-src',
  'worker-src',
  'frame-ancestors',
  'form-action',
  'base-uri',
  'manifest-src',
  'navigate-to',
  'prefetch-src',
  'sandbox',
  'block-all-mixed-content',
  'upgrade-insecure-requests',
  'require-trusted-types-for',
  'trusted-types',
  'report-uri',
  'report-to',
];

export const BOOLEAN_CSP_DIRECTIVES = [
  'block-all-mixed-content',
  'upgrade-insecure-requests',
] as const;

export const UNSAFE_CSP_VALUES = [
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'unsafe-hashes'",
  '*',
] as const;

export const CSP_FORBIDDEN_CHARS = /[;\n\r]/;

export const NONCE_PATTERN = /^[A-Za-z0-9+/]+=*$/;

export const HASH_PATTERN = /^'sha(256|384|512)-[A-Za-z0-9+/]+=*'$/;
