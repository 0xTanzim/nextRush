export const COMPRESSION_ENCODINGS = {
  BROTLI: 'br',
  GZIP: 'gzip',
  DEFLATE: 'deflate',
} as const;

export const ENCODING_PRIORITY: readonly string[] = ['deflate', 'gzip', 'br'];

export const DEFAULT_COMPRESSION_LEVEL = 6;

export const MAX_ZLIB_LEVEL = 9;

export const MAX_BROTLI_LEVEL = 11;

export const MIN_COMPRESSION_LEVEL = 0;

export const DEFAULT_THRESHOLD = 1024;

export const MIN_THRESHOLD = 0;

export const MAX_THRESHOLD = 1024 * 1024;

export const DEFAULT_COMPRESSIBLE_TYPES: readonly string[] = [
  'text/plain',
  'text/html',
  'text/css',
  'text/javascript',
  'text/xml',
  'text/csv',
  'text/markdown',

  'application/json',
  'application/javascript',
  'application/xml',
  'application/xhtml+xml',
  'application/rss+xml',
  'application/atom+xml',
  'application/x-javascript',
  'application/ld+json',
  'application/manifest+json',
  'application/graphql+json',

  'application/x-font-ttf',
  'application/vnd.ms-fontobject',
  'font/opentype',
  'font/ttf',
  'font/eot',
  'font/otf',
  'font/woff',

  'image/svg+xml',
  'image/x-icon',
  'image/bmp',

  'application/wasm',
];

export const DEFAULT_EXCLUDED_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',

  'video/*',

  'audio/*',

  'application/zip',
  'application/gzip',
  'application/x-gzip',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/x-bzip',
  'application/x-bzip2',

  'font/woff2',
  'application/font-woff2',

  'application/pdf',
  'application/octet-stream',
];

export const NO_COMPRESS_STATUS_CODES: readonly number[] = [
  204,
  304,
];

export const NO_BODY_METHODS: readonly string[] = ['HEAD'];

export const MAX_COMPRESSION_RATIO = 1000;

export const MAX_IN_MEMORY_SIZE = 10 * 1024 * 1024;

export const VARY_HEADER = 'Accept-Encoding';

export const DEFAULT_OPTIONS = {
  gzip: true,
  deflate: true,
  brotli: true,
  level: DEFAULT_COMPRESSION_LEVEL,
  threshold: DEFAULT_THRESHOLD,
  contentTypes: DEFAULT_COMPRESSIBLE_TYPES,
  exclude: DEFAULT_EXCLUDED_TYPES,
} as const;
