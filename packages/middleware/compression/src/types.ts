import type { Context, Middleware } from '@nextrush/types';

export type CompressionEncoding = 'gzip' | 'deflate' | 'br';

export type CompressionAlgorithm = CompressionEncoding;

export type WebCompressionFormat = 'gzip' | 'deflate' | 'deflate-raw';

export interface CompressionOptions {
  gzip?: boolean;

  deflate?: boolean;

  brotli?: boolean;

  level?: number;

  threshold?: number;

  contentTypes?: readonly string[];

  exclude?: readonly string[];

  filter?: (ctx: Context) => boolean;

  skip?: (ctx: Context) => boolean;

  breachMitigation?: boolean;
}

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

export interface CompressionInfo {
  encoding: CompressionEncoding;
  originalSize: number;
  compressedSize: number;
  ratio: number;
  duration?: number;
}

export interface CompressionResult {
  data: Uint8Array;
  info: CompressionInfo;
}

export interface AcceptEncodingEntry {
  encoding: string;
  quality: number;
}

export interface NegotiationResult {
  encoding: CompressionEncoding | null;
  accepted: AcceptEncodingEntry[];
}

export type CompressionMiddleware = Middleware;

export interface CompressionState {
  compression?: CompressionInfo;
}

export interface RuntimeCapabilities {
  hasCompressionStreams: boolean;
  hasNodeZlib: boolean;
  hasBrotli: boolean;
  runtime: 'node' | 'bun' | 'deno' | 'edge' | 'browser' | 'unknown';
}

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

export const CompressionErrorCode = {
  ENCODING_NOT_SUPPORTED: 'ENCODING_NOT_SUPPORTED',
  COMPRESSION_FAILED: 'COMPRESSION_FAILED',
  DECOMPRESSION_FAILED: 'DECOMPRESSION_FAILED',
  RESPONSE_TOO_LARGE: 'RESPONSE_TOO_LARGE',
  SUSPICIOUS_RATIO: 'SUSPICIOUS_RATIO',
  INVALID_LEVEL: 'INVALID_LEVEL',
} as const;

export type CompressionErrorCodeType = typeof CompressionErrorCode[keyof typeof CompressionErrorCode];
