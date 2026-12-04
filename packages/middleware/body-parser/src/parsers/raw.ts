/**
 * @nextrush/body-parser - Raw Parser
 *
 * Parse raw binary request bodies.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import {
  ALLOWED_RAW_KEYS,
  assertOptionKeys,
  DEFAULT_CONTENT_TYPES,
  DEFAULT_LIMITS,
  isBodylessMethod,
  markSkipOnBodyless,
} from '../constants.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, RawOptions } from '../types.js';
import { toRawBody } from '../utils/buffer.js';
import { matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { readBody } from './reader.js';

/**
 * The raw parser's halves: middleware, deliver, and bare read.
 *
 * @internal
 */
export interface RawParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
  readonly deliver: (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;
}

/**
 * Create the raw parser's middleware and its read/deliver helpers.
 *
 * @internal
 */
export function createRawParser(options: RawOptions = {}): RawParserParts {
  assertOptionKeys(options, ALLOWED_RAW_KEYS, 'raw');
  const {
    limit = DEFAULT_LIMITS.RAW,
    type = DEFAULT_CONTENT_TYPES.RAW,
    rawBody: _rawBody = false, // Raw parser always returns buffer, option kept for consistency
    verify,
    lazy = false,
  } = options;

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.RAW);
  const types = Array.isArray(type) ? type : [type];

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    return readBody(ctx, limitBytes).then(async (buffer) => {
      const body = toRawBody(buffer);
      if (verify) {
        await verify(ctx, body, 'binary');
      }
      ctx.rawBody = body;
      return body;
    });
  };

  const deliver = (ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> =>
    read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });

  const middleware = markSkipOnBodyless(((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    if (isBodylessMethod(ctx.method) || hasResolvedBody(ctx)) {
      return next ? next() : RESOLVED_PROMISE;
    }
    const contentType =
      ctx.get !== undefined ? ctx.get('content-type') : readHeader(ctx, 'content-type');
    if (!matchContentType(contentType, types)) {
      return next ? next() : RESOLVED_PROMISE;
    }

    if (lazy) {
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    return deliver(ctx, next);
  }) as unknown as Middleware);

  return { middleware, read, deliver };
}

/**
 * Create raw body parser middleware.
 *
 * Parses incoming requests with `application/octet-stream` content type
 * and sets `ctx.body` to the raw Buffer.
 *
 * @param options - Parser configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { raw } from '@nextrush/body-parser';
 *
 * const app = createApp();
 *
 * // Parse binary data
 * app.use(raw());
 *
 * // Parse with custom types
 * app.use(raw({
 *   type: ['application/octet-stream', 'image/*'],
 *   limit: '50mb',
 * }));
 *
 * app.post('/upload', async (ctx) => {
 *   const buffer = ctx.body; // Buffer
 *   // Process binary data...
 * });
 * ```
 */
export function raw(options: RawOptions = {}): Middleware {
  return createRawParser(options).middleware;
}
