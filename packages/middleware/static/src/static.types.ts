import type { Context, Next } from '@nextrush/types';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface NodeContext extends Context {
  readonly raw: {
    readonly req: IncomingMessage;
    readonly res: ServerResponse;
  };
}

export type NodeMiddleware = (ctx: NodeContext, next: Next) => void | Promise<void>;

export type DotfilesPolicy = 'ignore' | 'deny' | 'allow';

export interface StatsLike {
  size: number;
  mtime: Date;
  ino?: number;
  dev?: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

export interface StaticOptions {
  root: string;
  prefix?: `/${string}` | '';
  index?: string | false;
  fallthrough?: boolean;
  redirect?: boolean;
  maxAge?: number;
  immutable?: boolean;
  dotfiles?: DotfilesPolicy;
  extensions?: string[];
  setHeaders?: (ctx: NodeContext, absolutePath: string, stat: StatsLike) => void;
  etag?: boolean;
  lastModified?: boolean;
  acceptRanges?: boolean;
  highWaterMark?: number;
  followSymlinks?: boolean;
  xContentTypeOptions?: boolean;
  /**
   * Downgrades script-capable responses (`image/svg+xml`, `text/html`, `application/xhtml+xml`)
   * to `application/octet-stream` with `Content-Disposition: attachment` and
   * `Content-Security-Policy: sandbox; default-src 'none'`.
   */
  untrusted?: boolean;
  streamTimeout?: number;
}

export interface NormalizedStaticOptions {
  root: string;
  prefix: string;
  index: string | false;
  fallthrough: boolean;
  redirect: boolean;
  maxAge: number;
  immutable: boolean;
  cacheControlValue: string;
  dotfiles: DotfilesPolicy;
  extensions: string[];
  setHeaders?: (ctx: NodeContext, absolutePath: string, stat: StatsLike) => void;
  etag: boolean;
  lastModified: boolean;
  acceptRanges: boolean;
  highWaterMark: number;
  followSymlinks: boolean;
  xContentTypeOptions: boolean;
  untrusted: boolean;
  streamTimeout: number;
}

export interface RangeResult {
  start: number;
  end: number;
}

export interface StaticContext extends NodeContext {
  staticFile?: {
    path: string;
    stat: StatsLike;
  };
}
