import * as fsp from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { NextRushError } from '@nextrush/errors';
import { REMOVE_RESPONSE_HEADER_KEY } from '@nextrush/http-codec/symbols';
import { getCachedFileMetadata } from './metadata-cache';
import type { NodeContext, NormalizedStaticOptions, StatsLike } from './static.types';
import { isFresh, isIfRangeSatisfied, isScriptCapable, parseRange, shouldIgnoreRange } from './utils';

interface RemovableHeaders {
  [REMOVE_RESPONSE_HEADER_KEY]?: (field: string) => void;
}

class StaticFileChangedError extends NextRushError {
  constructor() {
    super('Static file changed before it could be opened', {
      code: 'NR_STATIC_FILE_CHANGED',
      status: 404,
      expose: true,
      fix: 'Retry the request for the updated static asset.',
    });
  }
}

function getNodeResponse(ctx: NodeContext): NodeContext['raw']['res'] | undefined {
  const res = (ctx.raw as { res?: unknown } | undefined)?.res;
  if (
    res !== null &&
    typeof res === 'object' &&
    typeof (res as { on?: unknown }).on === 'function' &&
    typeof (res as { removeListener?: unknown }).removeListener === 'function'
  ) {
    return res as NodeContext['raw']['res'];
  }
  return undefined;
}

function removeStagedHeader(ctx: NodeContext, field: string): void {
  const removable = ctx as NodeContext & RemovableHeaders;
  removable[REMOVE_RESPONSE_HEADER_KEY]?.(field);
}

function setFileHeaders(
  ctx: NodeContext,
  absolutePath: string,
  stat: StatsLike,
  options: NormalizedStaticOptions
): string {
  const cached = getCachedFileMetadata(absolutePath, stat);

  const neutralize = options.untrusted && isScriptCapable(absolutePath);
  const mimeType = neutralize ? 'application/octet-stream' : cached.mimeType;
  ctx.set('Content-Type', mimeType);

  if (options.untrusted) {
    ctx.set('Content-Disposition', 'attachment');
    ctx.set('Content-Security-Policy', "sandbox; default-src 'none'");
  }

  if (options.xContentTypeOptions) {
    ctx.set('X-Content-Type-Options', 'nosniff');
  }

  ctx.set('Content-Length', stat.size);

  if (options.lastModified) {
    ctx.set('Last-Modified', cached.lastModifiedString);
  }

  let etag = '';
  if (options.etag) {
    etag = cached.etag;
    ctx.set('ETag', etag);
  }

  if (options.acceptRanges) {
    ctx.set('Accept-Ranges', 'bytes');
  }

  if (options.cacheControlValue) {
    ctx.set('Cache-Control', options.cacheControlValue);
  }

  if (options.setHeaders) {
    options.setHeaders(ctx, absolutePath, stat);
  }

  return etag;
}

export async function sendFile(
  ctx: NodeContext,
  absolutePath: string,
  stat: StatsLike,
  options: NormalizedStaticOptions
): Promise<void> {
  const etag = setFileHeaders(ctx, absolutePath, stat, options);

  if (options.etag || options.lastModified) {
    if (isFresh(ctx, stat, etag)) {
      ctx.status = 304;
      ctx.send(null);
      return;
    }
  }

  const rangeHeader = ctx.headers.range;
  let range: { start: number; end: number } | null | undefined;
  if (
    options.acceptRanges &&
    typeof rangeHeader === 'string' &&
    !shouldIgnoreRange(rangeHeader) &&
    isIfRangeSatisfied(ctx, stat, etag)
  ) {
    range = parseRange(rangeHeader, stat.size);
    if (!range) {
      ctx.status = 416;
      ctx.set('Content-Range', `bytes */${String(stat.size)}`);
      removeStagedHeader(ctx, 'Content-Length');
      ctx.send(null);
      return;
    }
    ctx.status = 206;
    ctx.set('Content-Range', `bytes ${String(range.start)}-${String(range.end)}/${String(stat.size)}`);
    ctx.set('Content-Length', range.end - range.start + 1);
  }

  if (ctx.method === 'HEAD') {
    ctx.set('Content-Length', range ? range.end - range.start + 1 : stat.size);
    ctx.send(null);
    return;
  }

  const noFollow = options.followSymlinks ? 0 : fsConstants.O_NOFOLLOW;
  const handle = await fsp.open(absolutePath, fsConstants.O_RDONLY | noFollow);
  let ownsHandle = true;

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile() ||
      ('ino' in stat && openedStat.ino !== stat.ino) ||
      ('dev' in stat && openedStat.dev !== stat.dev)) {
      throw new StaticFileChangedError();
    }

    if (range !== undefined && range !== null) {
      const nodeRes = getNodeResponse(ctx);
      if (nodeRes !== undefined) {
        const stream = handle.createReadStream({ start: range.start, end: range.end });
        await streamToResponse(ctx, nodeRes, stream, options.streamTimeout);
        return;
      }
      ownsHandle = false;
      await streamToWebResponse(ctx, handle, range, options.streamTimeout, options.highWaterMark);
      return;
    }

    if (stat.size <= options.highWaterMark) {
      const content = await handle.readFile();

      if (content.length !== stat.size) {
        ctx.set('Content-Length', content.length);
      }

      ctx.send(content);
      return;
    }

    const nodeRes = getNodeResponse(ctx);
    if (nodeRes !== undefined) {
      const stream = handle.createReadStream();
      await streamToResponse(ctx, nodeRes, stream, options.streamTimeout);
      return;
    }
    ownsHandle = false;
    await streamToWebResponse(ctx, handle, undefined, options.streamTimeout, options.highWaterMark);
  } finally {
    if (ownsHandle) {
      await handle.close().catch(() => undefined);
    }
  }
}

async function streamToWebResponse(
  ctx: NodeContext,
  handle: FileHandle,
  range: { start: number; end: number } | undefined,
  timeout: number,
  highWaterMark: number
): Promise<void> {
  const chunkSize = Math.max(1, Math.min(highWaterMark, 64 * 1024));
  let position = range?.start ?? 0;
  const end = range?.end;
  const state = { closed: false };
  const isClosed = (): boolean => state.closed;
  let closePromise: Promise<void> | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let activeController: ReadableStreamDefaultController<Uint8Array> | undefined;

  const signal = (ctx as { signal?: AbortSignal }).signal;
  const onAbort = () => {
    void closeHandle();
    try {
      activeController?.error(
        signal?.reason ??
          new NextRushError('Stream aborted', {
            code: 'NR_STATIC_STREAM_ABORTED',
            status: 499,
            severity: 'error',
            retryable: false,
          })
      );
    } catch {
      return;
    }
  };

  const closeHandle = (): Promise<void> => {
    if (closePromise !== undefined) return closePromise;
    state.closed = true;
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    if (signal !== undefined) {
      signal.removeEventListener('abort', onAbort);
    }
    closePromise = handle.close().catch(() => undefined);
    return closePromise;
  };

  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      activeController = controller;
      if (signal?.aborted) {
        onAbort();
        return;
      }
      if (signal !== undefined) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      if (timeout > 0) {
        timeoutId = setTimeout(() => {
          void closeHandle();
          try {
            controller.error(new NextRushError('Stream timeout', { code: 'NR_STATIC_STREAM_TIMEOUT', status: 504 }));
          } catch {
            return;
          }
        }, timeout);
        (timeoutId as { unref?: () => void }).unref?.();
      }
    },
    async pull(controller) {
      if (isClosed()) return;
      const remaining = end === undefined ? chunkSize : end - position + 1;
      if (remaining <= 0) {
        await closeHandle();
        controller.close();
        return;
      }
      const toRead = Math.min(chunkSize, remaining);
      const buffer = new Uint8Array(toRead);
      try {
        const { bytesRead } = await handle.read(buffer, 0, toRead, position);
        if (isClosed()) return;
        if (bytesRead === 0) {
          await closeHandle();
          controller.close();
          return;
        }
        position += bytesRead;
        controller.enqueue(bytesRead === buffer.byteLength ? buffer : buffer.subarray(0, bytesRead));
        if (end !== undefined && position > end) {
          await closeHandle();
          controller.close();
        }
      } catch (err) {
        await closeHandle();
        controller.error(err);
      }
    },
    async cancel() {
      await closeHandle();
    },
  });

  try {
    if (typeof ctx.sendStream === 'function') {
      await ctx.sendStream(webStream);
    } else {
      ctx.send(webStream);
    }
  } catch (err) {
    await closeHandle();
    throw err;
  }
}

function streamToResponse(
  ctx: NodeContext,
  nodeRes: NodeContext['raw']['res'],
  stream: ReturnType<FileHandle['createReadStream']>,
  timeout: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    let closeListener: (() => void) | undefined;

    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      if (closeListener !== undefined) {
        nodeRes.removeListener('close', closeListener);
        closeListener = undefined;
      }
    };

    const settle = (fn: () => void) => {
      if (!settled) {
        settled = true;
        cleanup();
        fn();
      }
    };

    const endWithError = (status: number) => {
      if (!nodeRes.headersSent) {
        ctx.status = status;
        nodeRes.statusCode = status;
        removeStagedHeader(ctx, 'Content-Length');
        nodeRes.removeHeader('content-length');
        nodeRes.end();
      } else if (!nodeRes.writableEnded && !nodeRes.destroyed) {
        // Destroy the socket so post-header stream failures do not leave the client hanging.
        nodeRes.destroy();
      }
    };

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        settle(() => {
          endWithError(504);
          stream.destroy();
          reject(new NextRushError('Stream timeout', { code: 'NR_STATIC_STREAM_TIMEOUT', status: 504 }));
        });
      }, timeout);
    }

    stream.on('error', (err) => {
      settle(() => {
        endWithError(500);
        reject(err);
      });
    });

    stream.on('end', () => {
      settle(resolve);
    });

    closeListener = () => {
      if (!settled) {
        stream.destroy();
        settle(resolve);
      }
    };
    nodeRes.on('close', closeListener);

    ctx.send(stream);
  });
}
