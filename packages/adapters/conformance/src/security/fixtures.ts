/**
 * Shared security-suite fixtures for cross-adapter parity (task 2.2).
 *
 * Values are intentionally raw targets/headers — the harness must feed them
 * through each adapter unchanged so findings stay observable, not assumed.
 *
 * @packageDocumentation
 */

/** Forged / mixed forwarded-header chains used by trust-policy tests. */
export const FORGED_FORWARDED_CHAINS = {
  /** Client-forged leftmost entry in front of a real peer. */
  leftmostForged: {
    'x-forwarded-for': '203.0.113.9, 10.0.0.5',
  },
} as const;

/** Dot-segment path variants (SEC-09) — non-traversal spellings that must accept. */
export const DOT_SEGMENT_PATHS = {
  /** Must accept — dots are filename content, not traversal segments. */
  accept: ['/files/archive.tar.gz', '/files/..hidden.txt'],
} as const;

/** Mixed-case request target (SEC-02 path surface). */
export const PATH_TARGET_VARIANTS = {
  mixedCaseAdminUsers: '/ADMIN/users',
} as const;

/** Malformed header value for grammar / injection probes (SEC-12). */
export const MALFORMED_HEADERS = {
  valueWithCr: { 'x-custom': 'a\rb' },
} as const;
