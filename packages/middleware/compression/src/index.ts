export {
  brotli,
  compression,
  deflate,
  getCompressionInfo,
  gzip,
  secureCompressionOptions,
  wasCompressed,
} from './middleware.js';

export { compression as default } from './middleware.js';

export {
  compress,
  compressData,
  compressToBuffer,
  detectCapabilities,
  estimateCompressedSize,
  getBestAvailableEncoding,
  isCompressionBeneficial,
  isEncodingSupported,
  resetCapabilities,
} from './compressor.js';

export {
  acceptsCompression,
  getAcceptedEncodings,
  getEncodingQuality,
  isEncodingAccepted,
  negotiateEncoding,
  parseAcceptEncoding,
  selectEncoding,
} from './negotiation.js';

export {
  extractMimeType,
  getCompressionRecommendation,
  isAlreadyCompressed,
  isBinaryContent,
  isCompressible,
  isTextContent,
  matchesAnyPattern,
  matchesPattern,
} from './content-type.js';

export {
  COMPRESSION_ENCODINGS,
  DEFAULT_COMPRESSIBLE_TYPES,
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_EXCLUDED_TYPES,
  DEFAULT_OPTIONS,
  DEFAULT_THRESHOLD,
  ENCODING_PRIORITY,
  MAX_BROTLI_LEVEL,
  MAX_COMPRESSION_RATIO,
  MAX_IN_MEMORY_SIZE,
  MAX_ZLIB_LEVEL,
  NO_BODY_METHODS,
  NO_COMPRESS_STATUS_CODES,
  VARY_HEADER,
} from './constants.js';

export type {
  AcceptEncodingEntry,
  CompressionAlgorithm,
  CompressionEncoding,
  CompressionErrorCodeType,
  CompressionInfo,
  CompressionMiddleware,
  CompressionOptions,
  CompressionResult,
  CompressionState,
  NegotiationResult,
  ResolvedCompressionOptions,
  RuntimeCapabilities,
  WebCompressionFormat,
} from './types.js';

export { CompressionError, CompressionErrorCode } from './types.js';
