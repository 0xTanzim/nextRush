/**
 * @nextrush/body-parser - Combined Parser
 *
 * Combined body parser that handles multiple content types.
 *
 * @packageDocumentation
 */

import { RESOLVED_PROMISE, type Middleware } from '@nextrush/types';

import { DEFAULT_CONTENT_TYPES, isBodylessMethod } from '../constants.js';
import { Errors } from '../errors.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, BodyParserOptions } from '../types.js';
import { matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { createJsonParser, type JsonParserParts } from './json.js';
import { createRawParser, type RawParserParts } from './raw.js';
import { createTextParser, type TextParserParts } from './text.js';
import { createUrlEncodedParser, type UrlEncodedParserParts } from './urlencoded.js';

/**
 * Create combined body parser middleware.
 *
 * This middleware automatically detects the content type and applies
 * the appropriate parser. By default, it handles JSON and URL-encoded bodies.
 * Text and raw parsing must be explicitly enabled.
 *
 * @param options - Parser configuration
 * @returns Middleware function
 *
 * @example
 * ```typescript
 * import { createApp } from '@nextrush/core';
 * import { bodyParser } from '@nextrush/body-parser';
 *
 * const app = createApp();
 *
 * // Use combined parser (JSON + URL-encoded by default)
 * app.use(bodyParser());
 *
 * // Enable text and raw parsing
 * app.use(bodyParser({
 *   json: { limit: '10mb', strict: true },
 *   urlencoded: { extended: true, depth: 5 },
 *   text: { limit: '5mb' },    // Enable text parsing
 *   raw: { limit: '10mb' },    // Enable raw parsing
 * }));
 *
 * app.post('/api/data', async (ctx) => {
 *   // ctx.body is automatically parsed based on content-type
 *   console.log(ctx.body);
 * });
 * ```
 */
export function bodyParser(options: BodyParserOptions = {}): Middleware {
  const {
    json: jsonOptions = {},
    urlencoded: urlencodedOptions = {},
    // Text and raw disabled by default for backward compatibility
    text: textOptions,
    raw: rawOptions,
    onUnsupportedContentType = 'ignore',
    lazy = false,
  } = options;

  // Helper to normalize type option to string array
  const normalizeTypes = (
    optionType: string | readonly string[] | undefined,
    defaultType: readonly string[]
  ): string[] => {
    if (optionType === undefined) {
      return [...defaultType];
    }
    if (typeof optionType === 'string') {
      return [optionType];
    }
    return [...optionType];
  };

  // Build content type matchers from options
  // This fixes HIGH-002: Combined parser now respects custom types
  const jsonTypes =
    jsonOptions !== false ? normalizeTypes(jsonOptions.type, DEFAULT_CONTENT_TYPES.JSON) : [];
  const urlencodedTypes =
    urlencodedOptions !== false
      ? normalizeTypes(urlencodedOptions.type, DEFAULT_CONTENT_TYPES.URLENCODED)
      : [];
  // Text and raw only enabled when explicitly configured (not undefined, not false)
  const hasTextOptions = textOptions !== undefined && textOptions !== false;
  const hasRawOptions = rawOptions !== undefined && rawOptions !== false;
  const textTypes = hasTextOptions
    ? normalizeTypes(
        (textOptions as Exclude<typeof textOptions, false | undefined>).type,
        DEFAULT_CONTENT_TYPES.TEXT
      )
    : [];
  const rawTypes = hasRawOptions
    ? normalizeTypes(
        (rawOptions as Exclude<typeof rawOptions, false | undefined>).type,
        DEFAULT_CONTENT_TYPES.RAW
      )
    : [];

  // Pre-create individual parsers. Only their read functions are used: the
  // combined parser already performed detection, so re-entering the middleware
  // would repeat it (BP-E).
  const jsonParser: JsonParserParts | null =
    jsonOptions !== false ? createJsonParser(jsonOptions) : null;
  const urlencodedParser: UrlEncodedParserParts | null =
    urlencodedOptions !== false ? createUrlEncodedParser(urlencodedOptions) : null;
  // Text and raw parsers only created when explicitly enabled
  const textParser: TextParserParts | null = hasTextOptions
    ? createTextParser(textOptions as Exclude<typeof textOptions, false | undefined>)
    : null;
  const rawParser: RawParserParts | null = hasRawOptions
    ? createRawParser(rawOptions as Exclude<typeof rawOptions, false | undefined>)
    : null;

  const deliverEager = (
    ctx: BodyParserContext,
    readPromise: Promise<unknown>,
    next?: () => Promise<void>
  ): Promise<void> =>
    readPromise.then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });

  return ((ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> => {
    // Skip methods that don't have bodies cleanly without async frame allocation
    if (isBodylessMethod(ctx.method) || hasResolvedBody(ctx)) {
      return next ? next() : RESOLVED_PROMISE;
    }

    // Get content type for routing
    const contentType = readHeader(ctx, 'content-type');

    // JSON
    if (jsonParser && matchContentType(contentType, jsonTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => jsonParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return deliverEager(ctx, jsonParser.read(ctx), next);
    }

    // URL-encoded
    if (urlencodedParser && matchContentType(contentType, urlencodedTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => urlencodedParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return deliverEager(ctx, urlencodedParser.read(ctx), next);
    }

    // Text
    if (textParser && matchContentType(contentType, textTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => textParser.read(ctx, contentType));
        return next ? next() : RESOLVED_PROMISE;
      }
      return deliverEager(ctx, textParser.read(ctx, contentType), next);
    }

    // Raw (fallback for binary)
    if (rawParser && matchContentType(contentType, rawTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => rawParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return deliverEager(ctx, rawParser.read(ctx), next);
    }

    // Multipart stub: media-type rejection (sync check -> rejected promise cleanly)
    if (contentType && contentType.startsWith('multipart/')) {
      return Promise.reject(
        Errors.unsupportedContentType(
          'multipart/form-data',
          'Use a dedicated multipart parser package for file uploads'
        )
      );
    }

    if (onUnsupportedContentType === 'reject' && contentType) {
      return Promise.reject(Errors.unsupportedContentType(contentType));
    }

    return next ? next() : RESOLVED_PROMISE;
  }) as unknown as Middleware;
}
