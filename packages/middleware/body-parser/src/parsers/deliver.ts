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
  if (!needsBytes) {
    return (ctx, next) =>
      readBodyTextMapped(ctx, limit, (text) => {
        ctx.body = parseBound(text);
        return next !== undefined ? next() : RESOLVED_PROMISE;
      });
  }

  return (ctx, next) =>
    read(ctx).then((body) => {
      ctx.body = body;
      return next !== undefined ? next() : RESOLVED_PROMISE;
    });
}
