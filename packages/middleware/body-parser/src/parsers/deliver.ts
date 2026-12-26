import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';

import type { BodyParserContext } from '../types.js';
import { readBodyTextMapped } from './reader.js';

export type BodyDeliver = (ctx: BodyParserContext, next?: () => Promise<void>) => Promise<void>;

export function createDeliver(
  needsBytes: boolean,
  limit: number,
  parseBound: (text: string) => unknown,
  read: (ctx: BodyParserContext) => Promise<unknown>
): BodyDeliver {
  const assignFromText = (ctx: BodyParserContext, text: string) => {
    ctx.body = parseBound(text);
  };

  const assignFromRead = (ctx: BodyParserContext, parsed: unknown) => {
    ctx.body = parsed;
  };

  return (ctx, next) => {
    if (!needsBytes) {
      return readBodyTextMapped(ctx, limit, (text) => {
        assignFromText(ctx, text);
        return next ? next() : RESOLVED_PROMISE;
      });
    }

    return read(ctx).then((parsed) => {
      assignFromRead(ctx, parsed);
      return next ? next() : RESOLVED_PROMISE;
    });
  };
}
