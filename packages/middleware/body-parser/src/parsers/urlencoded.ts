import { StageEffects, type Middleware } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/shared/executor';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';

import {
  ALLOWED_URLENCODED_KEYS,
  assertOptionKeys,
  DEFAULT_CONTENT_TYPES,
  DEFAULT_LIMITS,
  DEFAULT_PARAMETER_LIMITS,
  isBodylessMethod,
  markSkipOnBodyless,
} from '../constants.js';
import { Errors } from '../errors.js';
import { hasResolvedBody, installLazyReader } from '../lazy.js';
import type { BodyParserContext, UrlEncodedOptions } from '../types.js';
import { bufferToString, toRawBody } from '../utils/buffer.js';
import { matchContentType } from '../utils/content-type.js';
import { readHeader } from '../utils/header-value.js';
import { parseLimit } from '../utils/limit.js';
import { createUrlEncodedBag, parseUrlEncoded } from '../utils/url-decode.js';
import { readBody, readBodyTextMapped } from './reader.js';

const EMPTY_URLENCODED: Record<string, unknown> = Object.freeze(createUrlEncodedBag());

export interface UrlEncodedParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
  readonly deliver: (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;
}

export function createUrlEncodedParser(options: UrlEncodedOptions = {}): UrlEncodedParserParts {
  assertOptionKeys(options, ALLOWED_URLENCODED_KEYS, 'urlencoded');
  const {
    limit = DEFAULT_LIMITS.URLENCODED,
    type = DEFAULT_CONTENT_TYPES.URLENCODED,
    rawBody = false,
    extended = true,
    parameterLimit = DEFAULT_PARAMETER_LIMITS.MAX_PARAMS,
    depth = DEFAULT_PARAMETER_LIMITS.MAX_DEPTH,
    verify,
    lazy = false,
  } = options;

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.URLENCODED);
  const types = Array.isArray(type) ? type : [type];
  const useSimpleCheck =
    types.length === 1 && types[0] === 'application/x-www-form-urlencoded';
  const needsBytes = rawBody || verify !== undefined;

  const parseEncodedString = (str: string) => {
    if (str.length === 0) return EMPTY_URLENCODED;
    try {
      return parseUrlEncoded(str, extended, parameterLimit, depth);
    } catch (err) {
      if (err instanceof Error && err.name === 'BodyParserError') {
        throw err;
      }
      throw Errors.invalidUrlEncoded((err as Error).message);
    }
  };

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, parseEncodedString);
    }

    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (rawBody) {
        ctx.rawBody = toRawBody(buffer);
      }
      if (buffer.length === 0) {
        return EMPTY_URLENCODED;
      }
      if (verify) {
        await verify(ctx, toRawBody(buffer), 'utf-8');
      }
      return parseEncodedString(bufferToString(buffer));
    });
  };

  const deliver = (ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limitBytes, (str) => {
        ctx.body = parseEncodedString(str);
        return next ? next() : RESOLVED_PROMISE;
      });
    }

    return read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });
  };

  const middleware = markSkipOnBodyless((
    ctx: BodyParserContext,
    next?: () => Promise<void>
  ): Promise<void> => {
    if (isBodylessMethod(ctx.method) || hasResolvedBody(ctx)) {
      return next ? next() : RESOLVED_PROMISE;
    }
    const contentType =
      ctx.get !== undefined ? ctx.get('content-type') : readHeader(ctx, 'content-type');
    const isMatch = useSimpleCheck
      ? contentType === 'application/x-www-form-urlencoded' ||
        contentType === 'application/x-www-form-urlencoded; charset=utf-8' ||
        matchContentType(contentType, types)
      : matchContentType(contentType, types);
    if (!isMatch) {
      return next ? next() : RESOLVED_PROMISE;
    }

    if (lazy) {
      installLazyReader(ctx, () => read(ctx));
      return next ? next() : RESOLVED_PROMISE;
    }

    return deliver(ctx, next);
  });

  return { middleware: tagStageEffects(middleware, StageEffects.READS_BODY), read, deliver };
}

export function urlencoded(options: UrlEncodedOptions = {}): Middleware {
  return createUrlEncodedParser(options).middleware;
}
