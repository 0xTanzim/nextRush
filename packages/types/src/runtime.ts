import type { NodeStreamLike, WebStreamLike } from './http';

export type Runtime =
  | 'node'
  | 'bun'
  | 'deno'
  | 'deno-deploy'
  | 'cloudflare-workers'
  | 'vercel-edge'
  | 'edge'
  | 'unknown';

export type PlatformId =
  | 'lambda'
  | 'gcf'
  | 'azure'
  | 'cloudflare-workers'
  | 'vercel'
  | 'vercel-edge'
  | 'netlify-edge';

/**
 * `false` trusts nothing; `number` trusts that many hops from the right of `X-Forwarded-For`;
 * `string[]` trusts only peers/hops in those CIDR ranges or literal IPs.
 */
export type ProxyTrust = false | number | string[];

export interface RuntimeCapabilities {
  nodeStreams: boolean;
  webStreams: boolean;
  fileSystem: boolean;
  webSocket: boolean;
  fetch: boolean;
  cryptoSubtle: boolean;
  secureServing: boolean;
  http2: boolean;
  /** True when the platform preserves raw `.`/`..` segments in `request.url` without resolving them. */
  rawRequestTarget: boolean;
  diagnosticsChannel: boolean;
  eventLoopDelay: boolean;
  v8Profiler: boolean;
  jscProfiler: boolean;
  denoMemory: boolean;
  nativeOtelEnv: boolean;
  highResMonotonicClock: boolean;
}

export interface RuntimeInfo {
  runtime: Runtime;
  version: string | undefined;
  capabilities: RuntimeCapabilities;
}

export interface BodySource {
  text(): Promise<string>;
  /** `limit` overrides the construction-time limit for both Content-Length pre-check and streaming check. */
  buffer(limit?: number): Promise<Uint8Array>;
  json<T = unknown>(): Promise<T>;
  /**
   * Stream the request body. When the incoming byte count exceeds the configured
   * body limit, the stream errors mid-flight with `BodyTooLargeError` (status 413,
   * code `BODY_TOO_LARGE`) and the adapter tears down the connection; handlers
   * consuming `stream()` MUST handle stream errors before answering 200.
   */
  stream(): NodeStreamLike | WebStreamLike;
  readonly consumed: boolean;
  readonly contentLength: number | undefined;
  readonly contentType: string | undefined;
}

export interface BodySourceOptions {
  /** @default 1048576 */
  limit?: number;
  hardLimit?: number;
  /** @default 'utf-8' */
  encoding?: 'utf-8' | 'utf8' | 'ascii' | 'latin1' | 'iso-8859-1' | 'utf-16le' | 'utf-16be';
}
