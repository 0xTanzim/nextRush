export const FORGED_FORWARDED_CHAINS = {
  leftmostForged: {
    'x-forwarded-for': '203.0.113.9, 10.0.0.5',
  },
} as const;

// Dots are filename content, not traversal segments.
export const DOT_SEGMENT_PATHS = {
  accept: ['/files/archive.tar.gz', '/files/..hidden.txt'],
} as const;

export const PATH_TARGET_VARIANTS = {
  mixedCaseAdminUsers: '/ADMIN/users',
} as const;

export const MALFORMED_HEADERS = {
  valueWithCr: { 'x-custom': 'a\rb' },
} as const;
