import { MIDDLEWARE_META, type Context, type Middleware, type Next } from '@nextrush/types';

import { BODYLESS_METHODS, FORM_DATA_CONTENT_TYPE, extractBoundary } from './constants.js';
import { Errors } from './errors.js';
import { parseMultipart, precompileFormDataOptions } from './parser.js';
import type { FormDataOptions, FormDataState } from './types.js';

export function formData(options: FormDataOptions = {}): Middleware {
  const precompiled = precompileFormDataOptions(options);
  const maxBodySize = precompiled.limits.maxBodySize;

  const mw: Middleware = async (ctx: Context, next: Next): Promise<void> => {
    if (BODYLESS_METHODS.has(ctx.method)) {
      await next();
      return;
    }

    const rawContentType = getRawContentType(ctx.headers);
    if (!rawContentType || !rawContentType.toLowerCase().startsWith(FORM_DATA_CONTENT_TYPE)) {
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

  Object.defineProperty(mw, MIDDLEWARE_META, {
    value: { name: 'formData', category: 'parsing' },
    enumerable: false,
    configurable: true,
  });

  return mw;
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
  if (ctx.bodySource && !ctx.bodySource.consumed) {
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

  if (ctx.raw?.req) {
    const req = ctx.raw.req as unknown;

    if (typeof req === 'object' && req !== null && 'body' in (req as object)) {
      const body = (req as Record<string, unknown>)['body'];
      if (isWebReadableStream(body)) {
        return body as ReadableStream<Uint8Array>;
      }
    }

    if (isNodeReadable(req)) {
      return readableToWebStream(req);
    }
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

function isNodeReadable(obj: unknown): boolean {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    typeof (obj as Record<string, unknown>).pipe === 'function'
  );
}

function readableToWebStream(readable: unknown): ReadableStream<Uint8Array> {
  const iterable = readable as AsyncIterable<Uint8Array>;

  return new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of iterable) {
          controller.enqueue(
            chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBuffer)
          );
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
