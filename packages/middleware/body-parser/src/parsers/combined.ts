import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  JSON_FAST_STAGE_KEY,
  StageEffects,
  stampMiddlewareMeta,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';

import {
  ALLOWED_BODY_PARSER_KEYS,
  assertOptionKeys,
  DEFAULT_CONTENT_TYPES,
  markSkipOnBodyless,
} from '../constants.js';
import { Errors } from '../errors.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, BodyParserOptions } from '../types.js';
import { isJsonContentType, matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { createJsonParser, type JsonParserParts } from './json.js';
import { createRawParser, type RawParserParts } from './raw.js';
import { createTextParser, type TextParserParts } from './text.js';
import { createUrlEncodedParser, type UrlEncodedParserParts } from './urlencoded.js';

function withDefaultLimit<T extends { readonly limit?: number | string }>(
  subOptions: T,
  defaultLimitBytes: number | undefined
): T {
  if (defaultLimitBytes === undefined || subOptions.limit !== undefined) {
    return subOptions;
  }
  return { ...subOptions, limit: defaultLimitBytes };
}

export function bodyParser(options: BodyParserOptions = {}): Middleware {
  assertOptionKeys(options, ALLOWED_BODY_PARSER_KEYS, 'bodyParser');
  const {
    limit,
    json: jsonOptions = {},
    urlencoded: urlencodedOptions = {},
    text: textOptions,
    raw: rawOptions,
    onUnsupportedContentType = 'ignore',
    lazy = false,
  } = options;

  const mode: unknown = onUnsupportedContentType;
  if (mode !== 'ignore' && mode !== 'reject') {
    // ax-allow: web-spec
    throw new TypeError(
      `bodyParser(): invalid onUnsupportedContentType "${String(mode)}". Expected 'ignore' or 'reject'.`
    );
  }
  const defaultLimitBytes = limit !== undefined ? parseLimit(limit, 0) : undefined;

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

  const jsonParser: JsonParserParts | null =
    jsonOptions !== false ? createJsonParser(withDefaultLimit(jsonOptions, defaultLimitBytes)) : null;
  const urlencodedParser: UrlEncodedParserParts | null =
    urlencodedOptions !== false
      ? createUrlEncodedParser(withDefaultLimit(urlencodedOptions, defaultLimitBytes))
      : null;
  const hasTextOptions = textOptions !== undefined && textOptions !== false;
  const hasRawOptions = rawOptions !== undefined && rawOptions !== false;
  const textParser: TextParserParts | null = hasTextOptions
    ? createTextParser(
        withDefaultLimit(
          textOptions,
          defaultLimitBytes
        )
      )
    : null;
  const rawParser: RawParserParts | null = hasRawOptions
    ? createRawParser(
        withDefaultLimit(
          rawOptions,
          defaultLimitBytes
        )
      )
    : null;

  const jsonTypes =
    jsonOptions !== false ? normalizeTypes(jsonOptions.type, DEFAULT_CONTENT_TYPES.JSON) : [];
  const useSimpleJsonCheck = jsonTypes.length === 1 && jsonTypes[0] === 'application/json';
  const urlencodedTypes =
    urlencodedOptions !== false
      ? normalizeTypes(urlencodedOptions.type, DEFAULT_CONTENT_TYPES.URLENCODED)
      : [];
  const textTypes = hasTextOptions
    ? normalizeTypes(
        (textOptions).type,
        DEFAULT_CONTENT_TYPES.TEXT
      )
    : [];
  const rawTypes = hasRawOptions
    ? normalizeTypes(
        (rawOptions).type,
        DEFAULT_CONTENT_TYPES.RAW
      )
    : [];

  const mw = markSkipOnBodyless((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    const method = ctx.method;
    if (
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      method === 'TRACE' ||
      hasResolvedBody(ctx)
    ) {
      return next ? next() : RESOLVED_PROMISE;
    }

    const contentType =
      ctx.get !== undefined ? ctx.get('content-type') : readHeader(ctx, 'content-type');
    if (contentType === undefined) {
      return next ? next() : RESOLVED_PROMISE;
    }

    if (
      jsonParser &&
      (useSimpleJsonCheck
        ? contentType === 'application/json' ||
          contentType === 'application/json; charset=utf-8' ||
          isJsonContentType(contentType)
        : matchContentType(contentType, jsonTypes))
    ) {
      if (lazy) {
        installLazyReader(ctx, () => jsonParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return jsonParser.deliver(ctx, next);
    }

    if (urlencodedParser && matchContentType(contentType, urlencodedTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => urlencodedParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return urlencodedParser.deliver(ctx, next);
    }

    if (textParser && matchContentType(contentType, textTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => textParser.read(ctx, contentType));
        return next ? next() : RESOLVED_PROMISE;
      }
      return textParser.deliver(ctx, contentType, next);
    }

    if (rawParser && matchContentType(contentType, rawTypes)) {
      if (lazy) {
        installLazyReader(ctx, () => rawParser.read(ctx));
        return next ? next() : RESOLVED_PROMISE;
      }
      return rawParser.deliver(ctx, next);
    }

    if (contentType.startsWith('multipart/')) {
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
  });
  stampMiddlewareMeta(mw, { name: 'bodyParser', category: 'parsing' }, { configurable: true });
  const tagged = tagStageEffects(mw, lazy ? StageEffects.NONE : StageEffects.READS_BODY);
  if (!lazy && jsonParser !== null) {
    const fastMeta = (jsonParser.middleware as unknown as Record<symbol, unknown>)[
      JSON_FAST_STAGE_KEY
    ];
    if (fastMeta !== undefined) {
      Object.defineProperty(tagged, JSON_FAST_STAGE_KEY, {
        value: fastMeta,
        enumerable: false,
        configurable: true,
      });
    }
  }
  return tagged;
}
