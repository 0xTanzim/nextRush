/**
 * @nextrush/compression - Types
 *
 * TypeScript type definitions for compression middleware.
 *
 * @packageDocumentation
 */

import type { Context, Middleware } from '@nextrush/types';

/**
 * Compression encoding types.
 */
export type CompressionEncoding = 'gzip' | 'deflate' | 'br';

/**
 * Compression algorithm (alias for encoding).
 */
export type CompressionAlgorithm = CompressionEncoding;

/**
 * Web Compression Streams format.
 * Note: 'br' is non-standard and not widely supported in Web Compression Streams.
 */
export type WebCompressionFormat = 'gzip' | 'deflate' | 'deflate-raw';

/**
 * Compression middleware options.
 */
export interface CompressionOptions {
  /**
   * Enable gzip compression.
   * @default true
   */
  gzip?: boolean;

  /**
   * Enable deflate compression.
   * @default true
   */
  deflate?: boolean;

  /**
   * Enable Brotli compression.
   * Note: Brotli is only available in Node.js, Bun, and some Edge runtimes.
   * Falls back to gzip if Brotli is unavailable.
   * @default true
   */
  brotli?: boolean;

  /**
   * Compression level.
   * - 0-9 for gzip/deflate (0 = no compression, 9 = maximum)
   * - 0-11 for Brotli (0 = no compression, 11 = maximum)
   * @default 6
   */
  level?: number;

  /**
   * Minimum response size in bytes to compress.
   * Responses smaller than this threshold won't be compressed.
   * @default 1024 (1KB)
   */
  threshold?: number;

  /**
   * Content types to compress.
   * Supports exact matches and wildcard patterns (e.g., 'text/*').
   * @default DEFAULT_COMPRESSIBLE_TYPES
   */
  contentTypes?: readonly string[];

  /**
   * Content types to exclude from compression.
   * Supports exact matches and wildcard patterns.
   * @default DEFAULT_EXCLUDED_TYPES
   */
  exclude?: readonly string[];

  /**
   * Custom filter function to determine if response should be compressed.
   * Return `true` to compress, `false` to skip.
   * @param ctx - Request context
   * @returns Whether to compress the response
   */
  filter?: (ctx: Context) => boolean;

  /**
   * Per-response skip predicate (SEC-17), distinct from `filter`.
   *
   * @remarks
   * `filter` typically encodes a route/type-shaped policy decided once at
   * middleware construction; `skip` is checked per response and is the
   * intended hook for opting a specific response out — e.g. one carrying a
   * CSRF token or other secret, where compressing a response whose body
   * mixes a secret with attacker-reflected input creates a BREACH-class
   * side channel (see the BREACH/CSRF-token-pairing note on
   * {@link CompressionOptions.breachMitigation} and the package README).
   * Return `true` to skip compression for this response.
   * @param ctx - Request context
   * @returns Whether to skip compression for this response
   */
  skip?: (ctx: Context) => boolean;

  /**
   * Enable BREACH attack mitigation by adding random padding.
   * Recommended for responses that include user secrets and reflect user input.
   * @default false
   */
  breachMitigation?: boolean;
}

/**
 * Resolved compression options with all defaults applied.
 */
export interface ResolvedCompressionOptions {
  gzip: boolean;
  deflate: boolean;
  brotli: boolean;
  level: number;
  threshold: number;
  contentTypes: readonly string[];
  exclude: readonly string[];
  filter?: (ctx: Context) => boolean;
  skip?: (ctx: Context) => boolean;
  breachMitigation: boolean;
}

/**
 * Information about a compression operation.
 */
export interface CompressionInfo {
  encoding: CompressionEncoding;
  originalSize: number;
  compressedSize: number;
  /** Compression ratio (compressed/original) */
  ratio: number;
  duration?: number;
}

/**
 * Result of a compression operation.
 */
export interface CompressionResult {
  data: Uint8Array;
  info: CompressionInfo;
}

/**
 * Parsed Accept-Encoding entry.
 */
export interface AcceptEncodingEntry {
  encoding: string;
  quality: number;
}

/**
 * Result of encoding negotiation.
 */
export interface NegotiationResult {
  /** Selected encoding, or null if none suitable */
  encoding: CompressionEncoding | null;
  accepted: AcceptEncodingEntry[];
}

/**
 * Compression middleware function.
 */
export type CompressionMiddleware = Middleware;

/**
 * Context state added by compression middleware.
 */
export interface CompressionState {
  compression?: CompressionInfo;
}

/**
 * Runtime capabilities for compression.
 */
export interface RuntimeCapabilities {
  hasCompressionStreams: boolean;
  hasNodeZlib: boolean;
  hasBrotli: boolean;
  /** Current runtime name */
  runtime: 'node' | 'bun' | 'deno' | 'edge' | 'browser' | 'unknown';
}

/**
 * Compression error with additional context.
 */
export class CompressionError extends Error {
  readonly code: string;

  readonly encoding?: CompressionEncoding;

  constructor(message: string, code: string, encoding?: CompressionEncoding) {
    super(message);
    this.name = 'CompressionError';
    this.code = code;
    this.encoding = encoding;
    Object.setPrototypeOf(this, CompressionError.prototype);
  }
}

/**
 * Error codes for compression errors.
 */
export const CompressionErrorCode = {
  /** Encoding not supported in current runtime */
  ENCODING_NOT_SUPPORTED: 'ENCODING_NOT_SUPPORTED',
  /** Compression failed */
  COMPRESSION_FAILED: 'COMPRESSION_FAILED',
  /** Decompression failed */
  DECOMPRESSION_FAILED: 'DECOMPRESSION_FAILED',
  /** Response too large to compress in memory */
  RESPONSE_TOO_LARGE: 'RESPONSE_TOO_LARGE',
  /** Compression ratio suspicious (possible bomb) */
  SUSPICIOUS_RATIO: 'SUSPICIOUS_RATIO',
  /** Invalid compression level */
  INVALID_LEVEL: 'INVALID_LEVEL',
} as const;

export type CompressionErrorCodeType = typeof CompressionErrorCode[keyof typeof CompressionErrorCode];
