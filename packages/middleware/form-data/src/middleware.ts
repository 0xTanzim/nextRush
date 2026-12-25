import { isBodylessMethod } from '@nextrush/http-codec/http';
import { isNodeReadable } from '@nextrush/http-codec/text';
import {
  StageEffects,
  markSkipOnBodyless,
  stampMiddlewareMeta,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Next } from '@nextrush/types';

import { FORM_DATA_CONTENT_TYPE, extractBoundary } from './constants.js';
import { Errors } from './errors.js';
import { parseMultipart, precompileFormDataOptions } from './parser.js';
import type { FormDataOptions, FormDataState } from './types.js';

export function formData(options: FormDataOptions = {}): Middleware {
  const precompiled = precompileFormDataOptions(options);
  const maxBodySize = precompiled.limits.maxBodySize;

  const mw: Middleware = async (ctx: Context, next: Next): Promise<void> => {
    if (isBodylessMethod(ctx.method)) {
      await next();
      return;
    }

    const rawContentType = getRawContentType(ctx.headers);
    if (!isMultipartFormData(rawContentType)) {
      await next();
      return;
    }

    const boundary = extractBoundary(rawContentType);
    if (!boundary) {
      throw Errors.parseError('Missing boundary in Content-Type header');
    }

    const body = await getRequestBody(ctx, maxBodySize);
    if (!body) {
      throw Errors.parseError('Unable to read request body');
    }

    const result = await parseMultipart(body, boundary, options, precompiled);

    const state = ctx.state as Record<string, unknown>;
    const formDataState: FormDataState = {
      files: result.files,
      fields: result.fields,
    };

    state.files = formDataState.files;
    state.fields = formDataState.fields;

    await next();
  };

  markSkipOnBodyless(mw);
  tagStageEffects(mw, StageEffects.READS_BODY);
  return stampMiddlewareMeta(mw, { name: 'formData', category: 'parsing' }, { configurable: true });
}

function isMultipartFormData(rawContentType: string | undefined): rawContentType is string {
  if (typeof rawContentType !== 'string') return false;
  const semiIdx = rawContentType.indexOf(';');
  const mediaType = (semiIdx === -1 ? rawContentType : rawContentType.slice(0, semiIdx))
    .trim()
    .toLowerCase();
  return mediaType === FORM_DATA_CONTENT_TYPE;
}

function getRawContentType(
  headers: Record<string, string | string[] | undefined>
): string | undefined {
  const value = headers['content-type'];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

async function getRequestBody(
  ctx: Context,
  maxBodySize: number
): Promise<ReadableStream<Uint8Array> | Uint8Array | undefined> {
  if (!ctx.bodySource.consumed) {
    if (typeof ctx.bodySource.buffer === 'function') {
      try {
        return await ctx.bodySource.buffer(maxBodySize);
      } catch (err: unknown) {
        if (
          err !== null &&
          typeof err === 'object' &&
          (err as { code?: unknown }).code === 'BODY_TOO_LARGE'
        ) {
          throw Errors.bodySizeExceeded(maxBodySize);
        }
        throw err;
      }
    }

    const stream = ctx.bodySource.stream();

    if (isWebReadableStream(stream)) {
      return stream as ReadableStream<Uint8Array>;
    }

    if (isNodeReadable(stream)) {
      const streamObj = stream as unknown;
      if (
        typeof streamObj === 'object' &&
        streamObj !== null &&
        Symbol.asyncIterator in streamObj
      ) {
        return readableToWebStream(streamObj);
      }
    }

    return undefined;
  }

  return undefined;
}

function isWebReadableStream(obj: unknown): boolean {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    typeof (obj as Record<string, unknown>).getReader === 'function'
  );
}

function readableToWebStream(readable: unknown): ReadableStream<Uint8Array> {
  const iterable = readable as AsyncIterable<Uint8Array>;
  let iterator: AsyncIterator<Uint8Array, undefined, undefined> | undefined;
  let cancelled = false;
  const isCancelled = (): boolean => cancelled;

  const cleanup = async (): Promise<void> => {
    const iter = iterator;
    iterator = undefined;
    try {
      if (iter && typeof iter.return === 'function') {
        await iter.return();
      }
    } finally {
      const destroyable = readable as { destroy?: () => void; destroyed?: boolean };
      if (typeof destroyable.destroy === 'function' && destroyable.destroyed !== true) {
        // Omit error arg so Node Readables without an 'error' listener close cleanly.
        destroyable.destroy();
      }
    }
  };

  return new ReadableStream({
    async pull(controller) {
      if (isCancelled()) return;
      try {
        iterator ??= iterable[Symbol.asyncIterator]();
        const step = await iterator.next();
        if (isCancelled()) return;
        if (step.done) {
          iterator = undefined;
          controller.close();
          return;
        }
        const value: unknown = step.value;
        controller.enqueue(
          value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBufferLike)
        );
      } catch (error) {
        iterator = undefined;
        if (!isCancelled()) {
          controller.error(error);
        }
      }
    },
    async cancel() {
      cancelled = true;
      await cleanup();
    },
  });
}
