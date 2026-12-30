import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { StageEffects, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';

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

export interface RawParserParts {
  readonly middleware: Middleware;
  readonly read: (ctx: BodyParserContext) => Promise<unknown>;
  readonly deliver: (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;
}

export function createRawParser(options: RawOptions = {}): RawParserParts {
  assertOptionKeys(options, ALLOWED_RAW_KEYS, 'raw');
  const {
    limit = DEFAULT_LIMITS.RAW,
    type = DEFAULT_CONTENT_TYPES.RAW,
    rawBody: _rawBody = false,
    verify,
    lazy = false,
  } = options;

  const limitBytes = parseLimit(limit, DEFAULT_LIMITS.RAW);
  const types = Array.isArray(type) ? type : [type];

  const read = (ctx: BodyParserContext): Promise<unknown> => {
    return readBody(ctx, limitBytes).then(async (buffer) => {
      if (verify) {
        await verify(ctx, toRawBody(buffer), 'binary');
      }
      const body = toRawBody(buffer);
      ctx.rawBody = body;
      return body;
    });
  };

  const deliver = (ctx: BodyParserContext, next?: () => Promise<void>): Promise<void> =>
    read(ctx).then((parsed) => {
      ctx.body = parsed;
      return next ? next() : RESOLVED_PROMISE;
    });

  const middleware = markSkipOnBodyless((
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
  });

  return {
    middleware: tagStageEffects(middleware, lazy ? StageEffects.NONE : StageEffects.READS_BODY),
    read,
    deliver,
  };
}

export function raw(options: RawOptions = {}): Middleware {
  return createRawParser(options).middleware;
}
